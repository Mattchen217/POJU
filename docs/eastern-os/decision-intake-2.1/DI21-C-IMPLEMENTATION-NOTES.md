# DI21-C · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-C Personal Feature Analysis service + term mark |
| **Start HEAD** | `8019cc34e63b4df5659b08abcf48f0db8217de34` |
| **Implementation HEAD** | `c76ff52b1cc684d344ff1587ff0bf33045f5315d` |
| **Receipt / Final Tip** | _(this docs receipt commit; ≠ Implementation HEAD)_ |
| **Parent** | `8019cc34e63b4df5659b08abcf48f0db8217de34` |
| **Normative** | `PERSONAL-FEATURE-ANALYSIS.md` · `ACCEPTANCE-CRITERIA.md` (C-scoped) · `TURN-ORCHESTRATION.md` §analysis independence |

---

## 1. Scope (hard)

**In scope**

- `lib/poju/decision-intake/qa-personal-feature-analysis.ts` — independent generation service
- `qa-personal-feature-analysis-prompt.ts` — developer prompt
- Deterministic term mark via existing SSOT (`autoMarkBareTerms` / `prepareTextForGlossaryRender` family)
- Mocked / static regression for status ownership, source_fields, vernacular plain, independence, write boundary

**Out of scope (do not start)**

- DI21-D: parallel start with Primary, SSE `complete` before analysis, client reader lifecycle
- DI21-E: MessageBubble UI, IndexedDB binding, strip analysis from outbound history
- Model / Provider / High / routing / endpoint retune
- `public/sw.js`
- Writing analysis into DC / Understanding / Blueprint / Readiness / Gate / Freeze

---

## 2. Behavior shipped

1. No usable local chart → `status: unavailable`, **zero** Luna invoke.
2. Usable chart → exactly **one** `callQaGptLunaJson` with `emit_summary: false`, `profile: complex_chart_interpretation`, existing Luna Pro / High path.
3. Model may emit only `available` | `none`; code-owned statuses never accepted from model JSON.
4. USER payload ships **full** `structured` + effective `ziwei_closed_set` via `projectPersonalProfileForUser` — forbids `relevant_traits`-only feed.
5. `available` requires vernacular `plain_analysis`, real `basis_text`, and `source_fields` that pass `allLocalChartSourceFieldsExist`.
6. `basis_text_marked` from deterministic mark helpers — **no** `runEvidenceSoftGenerate`.
7. Each call mints new `analysis_id`; retries accept distinct `attempt_id`.
8. Service asserts decision-authority session references are unchanged after the call.

---

## 3. Regression (DI21-C)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-c-personal-feature-analysis` | mocked / static | PASS (9/9) |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-D/E **not started**.
