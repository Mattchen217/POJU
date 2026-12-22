# DI21-H Phase D — D1-FU2 Delivery Note

**Final status:** `D1-FU2 IMPLEMENTED — AWAITING INDEPENDENT REVIEW`

Do **not** mark PASS. Do **not** start Phase E. Do **not** run Live Model E2E.

---

## Git status

| Field | Value |
|-------|-------|
| **Start HEAD** | `783113f9d1f21b19545b45ab7ca6e43882693453` |
| **Current HEAD** | `783113f9d1f21b19545b45ab7ca6e43882693453` (uncommitted FU2 work) |
| **Branch** | `main` |
| **`origin/main`** | unchanged at `783113f9…` |
| **Commit / push / deploy** | **none** |
| **Live / Luna / OpenRouter** | **0** |
| **`public/sw.js`** | unchanged `CA33D7DEB77ED8CDA09A029585EE6670A5054C08F05630405BEDFF3EAD13844B` |

---

## Fix summary

### 1. Finalizer — no inheritance of association metadata

`finalizeCollectingAssistantMessage`:

1. Strips `di2_authorized_ask_plan_id` and `m1_authorized_question` from the provisional Assistant meta **before** merge.
2. Validates this call’s `authorized_ask_plan_id` via `resolveAuthorizedAskPlanIdForStamp` (rejects `null` / empty / whitespace-only; keeps original bytes when valid — no rewrite).
3. Writes `di2_authorized_ask_plan_id` + `m1_authorized_question` **only** when `authorized === true` **and** plan id is valid (`formalBindingOk`).
4. When `authorized === true` but plan id missing/invalid: keeps caller `di2_authorized_ask_displayed`, but **does not** stamp `m1_authorized_question` or plan id → new rows cannot enter legacy `turn_id` fallback.
5. When `authorized === false`: association keys stay absent after the strip; `di2_authorized_ask_displayed = false`.

### 2. Agent — plan id = plan actually placed into `finalContent`

Introduced `displayedAskPlanId`, set to `plan.plan_id` on every path that sets `authorizedAskDisplayed = true`:

- alreadySentPlan (idempotent re-present) — body = `plan.question_text.trim()`
- keepClarificationAsk (CAS reserve fail + post-guard keep)
- `plan_already_sent` authoritative re-present
- ordinary attach success — same `plan` (= `m1EffectivePlan`) that fed compose/ask bubble

Cleared to `null` whenever `authorizedAskDisplayed = false`.

Finalize receives:

```ts
authorized_ask_displayed: authorizedAskDisplayed && finalizePlanId != null
authorized_ask_plan_id: finalizePlanId  // from displayedAskPlanId only
```

If authorization is claimed without a proven displayed plan id → fail-closed (`null` / not authorized for stamp).

No Primary / Path / send-guard policy change — display identity plumbing only.

### 3. Tests

| Suite | Result |
|-------|--------|
| `scripts/test-di21-h-phase-d-d1-fu2-formal-display-binding.ts` | **12 passed, 0 failed (exit 0)** — finalizer A–F, e2e projection, legacy, agent source branch evidence |
| `scripts/test-di2-continuous-understanding-upgrade.ts` | **ALL passed (exit 0)** — includes D1-FU1 A–H |
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | **47 passed, 0 failed (exit 0)** — finalize callers updated with `authorized_ask_plan_id` where they assert bindable formal display |
| `scripts/test-understanding-gate-summary-layout.ts` | **ok (exit 0)** |
| `pnpm exec tsc --noEmit -p tsconfig.json` | **exit 0** |
| `pnpm build` | **exit 0** (sw.js regen restored from HEAD) |
| `git diff --check` (FU2 files) | **exit 0** |

---

## Changed files

| Path | Change |
|------|--------|
| `lib/poju/decision-intake/collecting-assistant-finalize.ts` | Strip/recompute association meta; `resolveAuthorizedAskPlanIdForStamp` |
| `lib/poju/agent.ts` | `displayedAskPlanId` tracking; finalize fail-closed without proven plan |
| `scripts/test-di21-h-phase-d-d1-fu2-formal-display-binding.ts` | **New** FU2 offline suite |
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | Pass `authorized_ask_plan_id` on authorized finalize fixtures |
| `docs/.../DI21-H-PHASE-D-D1-FU2-DELIVERY-NOTE.md` | This note |
| `docs/.../DI21-H-PHASE-D-D1-FU2-SOURCE-REVIEW.diff` | Full review diff |

**Not modified:** Primary prompts/USER payloads, Need authorization policy, Path, readiness, PFA, provenance resolver, SSOT Need grouping, `public/sw.js`.

---

## Unresolved / review focus

1. D1 / D1-FU1 / D1-FU2 remain **NOT PASS** until independent review of:
   - finalizer output objects (stale plan id truly absent);
   - new-message vs legacy distinction;
   - Agent `displayedAskPlanId` vs final `finalContent` correspondence (source evidence + production branch mapping covered; full handleUserMessage mock for every keepClarificationAsk CAS edge is not separately mocked beyond source contract + existing FU7/output-chain agent paths).
2. Pre-existing `test-understanding-context-integrity` FAIL 6 / 10 remain out of scope.

**STOP.**
