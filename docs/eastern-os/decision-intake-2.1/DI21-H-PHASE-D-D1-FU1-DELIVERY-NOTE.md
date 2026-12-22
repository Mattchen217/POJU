# DI21-H — Phase D D1-FU1: Bind Formal Display to Sent Question Record

| Field | Value |
|-------|-------|
| **Baseline / Start HEAD** | `783113f9d1f21b19545b45ab7ca6e43882693453` |
| **Current HEAD (uncommitted)** | `783113f9d1f21b19545b45ab7ca6e43882693453` |
| **`origin/main` Tip** | `783113f9d1f21b19545b45ab7ca6e43882693453` |
| **Branch** | `main` working tree (no commit / push) |
| **Live / Luna / OpenRouter** | **0** |
| **Deploy** | **not executed** |
| **Phase E** | **not started** |
| **D1 status** | **still NOT PASS** — FU1 ready for independent re-review |
| **`public/sw.js`** | unchanged `CA33D7DEB77ED8CDA09A029585EE6670A5054C08F05630405BEDFF3EAD13844B` |

---

## 1. Fix

Formal projection now requires an explicit association between the current-turn authorized Assistant display and `last_sent_question`.

### Production stamp

`finalizeCollectingAssistantMessage` accepts `authorized_ask_plan_id` and, when authorized, stamps:

- `meta.di2_authorized_ask_displayed = true`
- `meta.di2_authorized_ask_plan_id = <plan id>`
- legacy `m1_authorized_question = true`

`agent.ts` M1 collecting finalizer passes `m1EffectivePlan.plan_id` only when `authorizedAskDisplayed` is true (including same-plan idempotent re-present and keepClarificationAsk display paths that set the flag). This is display-provenance metadata only — send-guard / attach policy unchanged.

### Projection bind

`findCurrentTurnBoundLastSentQuestion()` requires all of:

1. Latest non-rejected user turn exists.
2. Later Assistant with authorized-display marker.
3. `resolveMessageProvenance()` → `assistant_formal_question`.
4. Association with exact `last_sent_question`:
   - Preferred: `meta.di2_authorized_ask_plan_id === last_sent_question.plan_id`
   - Legacy (no plan meta): `m1_authorized_question` and `last_sent_question.turn_id === latest user.client_id`
5. Non-empty `plan_id` + non-empty `question_text` on the sent record.

Fail closed otherwise. `formal_question_sent` returns exact stored `question_text` (no trim/rewrite). `current_focus_label` only after the same bind succeeds.

Stale `last_sent_question` + current-turn formal marker with a **different** displayed plan_id → null (covers the D1 review blocker).

---

## 2. Changed files (FU1 delta on top of D1 worktree)

| Path | Change |
|------|--------|
| `lib/poju/types.ts` | `meta.di2_authorized_ask_plan_id?: string` |
| `lib/poju/decision-intake/collecting-assistant-finalize.ts` | Accept/stamp `authorized_ask_plan_id`; clear when not authorized |
| `lib/poju/agent.ts` | Pass displayed plan id into finalize when authorized |
| `lib/poju/decision-intake/ui-projection.ts` | Bound formal proof via plan_id / legacy turn_id |
| `scripts/test-di2-continuous-understanding-upgrade.ts` | D1-FU1 A–H + D1-D fixture plan_id meta |
| `docs/.../DI21-H-PHASE-D-D1-FU1-DELIVERY-NOTE.md` | This note |
| `docs/.../DI21-H-PHASE-D-D1-FU1-SOURCE-REVIEW.diff` | Full review diff (includes prior D1 files in worktree) |

**Unchanged by design:** Primary prompts/parsing/USER payloads, Need authorization, Path, readiness, DIR/Blueprint/DDR, send-guard acceptance policy, provenance resolver semantics, PFA, provider/model/routing/timeout/high, `public/sw.js`.

---

## 3. Verification (this session)

```text
test-di2-continuous-understanding-upgrade.ts → ALL passed (exit 0)
  includes D1-A…E + D1-FU1 A–H

test-understanding-gate-summary-layout.ts → ok (exit 0)

test-understanding-context-integrity.ts → 11 passed, 2 failed (exit 1)
  FAIL 6 / FAIL 10 pre-existing (not D1-FU1)

pnpm exec tsc --noEmit -p tsconfig.json → exit 0
pnpm build → exit 0 (sw.js regen restored from HEAD)
git diff --check (FU1 files) → exit 0

sw.js SHA-256 before/after:
  CA33D7DEB77ED8CDA09A029585EE6670A5054C08F05630405BEDFF3EAD13844B
```

---

## 4. Confirmations

- No commit / push.
- No Live / real model calls / deploy.
- No Phase E.
- D1 remains **NOT PASS** until independent re-review.

**STOP — await independent source review.**
