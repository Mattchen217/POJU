# DI21-H — Phase D D1 UI State Repair

| Field | Value |
|-------|-------|
| **Start HEAD / baseline** | `783113f9d1f21b19545b45ab7ca6e43882693453` |
| **Production Code SHA (pre-commit tip)** | `783113f9d1f21b19545b45ab7ca6e43882693453` |
| **Final docs tip (pre-commit)** | same as Code SHA until this receipt is committed |
| **Current `origin/main` Tip** | `783113f9d1f21b19545b45ab7ca6e43882693453` |
| **Branch** | `main` (direct; no feature branch / worktree) |
| **Live / Luna / OpenRouter** | **0 requests** |
| **Deploy** | **not executed** |
| **Primary / PFA / Path / Need auth / provenance finalize** | **not modified** |
| **high / provider / routing** | **unchanged** |
| **`public/sw.js`** | **unchanged** (SHA-256 `CA33D7DEB77ED8CDA09A029585EE6670A5054C08F05630405BEDFF3EAD13844B` before & after; build regenerated then restored from HEAD) |
| **Phase E** | **not started** |

**Status:** D1 Code Review **PASS** after FU1 / FU2 / FU2-FU1. Live Model E2E **NOT RUN**. Do **not** claim Live PASS. Do **not** start Phase E. Uncommitted on `main`.

Repair history (same D1 task, not separate phases):

| Round | Independent review |
|-------|--------------------|
| D1 UI State Repair | NOT PASS — formal display not bound to last_sent plan |
| D1-FU1 | NOT PASS — finalizer inherited stale plan id |
| D1-FU2 | NOT PASS — authorization coupled to plan id |
| D1-FU2-FU1 | **PASS** — authorization/display facts independent of plan-id binding |

---

## 1. Formal-question proof rule (current turn)

A current-turn authorized formal question exists **only** when:

1. Locate the latest non-rejected `role=user` message in `session.messages`.
2. Scan Assistant messages **after** that user index.
3. A qualifying Assistant message must have an **explicit** authorized-display marker:
   - `meta.di2_authorized_ask_displayed === true`, **or**
   - legacy `meta.m1_authorized_question === true`.
4. Its **resolved** provenance via `resolveMessageProvenance()` must be `assistant_formal_question`.
5. Natural-response or system-status provenance alone never qualifies.
6. Formal Assistant messages from **before** the latest user turn do not qualify.

Implemented as `hasCurrentTurnAuthorizedFormalQuestion()` / `projectFormalQuestionSent()` in `ui-projection.ts`.

When proof succeeds:

- `formal_question_sent` = exact `understanding.last_sent_question.question_text` (non-empty + non-empty `plan_id`; **no** trim/rewrite).
- `current_question` = alias of `formal_question_sent`.
- `current_focus_label` derived only from the sent plan when `plan_id` matches `last_sent_question.plan_id`, else from sent `need_ids` / `dir_ids` via Need inventory / DC associations. **No** punctuation strip from the question; **no** open-Need / layer fallback.

When proof fails (or last_sent invalid):

```
formal_question_sent = null
current_question = null
current_focus_label = null
```

Never fall back to `adaptive_ask_plan` / `next_question_plan` / stale `last_sent_question` without current-turn proof / sorted open Needs / `current_intake_layer`.

---

## 2. Changed files

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/ui-projection.ts` | Formal-sent proof; null focus/question without proof; preserve Need identity + SSOT cluster; group by cluster |
| `lib/poju/decision-intake/report-need-ui-collection-cluster.ts` | **New** thin SSOT `collection_cluster` lookup (need_id → dir_id); no label regex |
| `components/poju/DecisionUnderstandingPanel.tsx` | Labels: information areas / formal question sent; remove layer focus fallback; show Current focus only with formal+focus |
| `scripts/test-di2-continuous-understanding-upgrade.ts` | D1-A–E regressions |
| `docs/.../DI21-H-PHASE-D-D1-UI-STATE-REPAIR-DELIVERY-RECEIPT.md` | This receipt |
| `docs/.../DI21-H-PHASE-D-D1-UI-STATE-REPAIR-SOURCE-REVIEW.diff` | Full source diff |

**Not modified:** Primary prompts/parsing, Need authorization, Path, readiness, DIR/Blueprint/DDR, final send guards, PFA, Primary USER payloads, `collecting-assistant-finalize.ts`, provenance helper semantics, provider/routing/model/timeout/reasoning effort, `public/sw.js`.

---

## 3. Evidence summary

### Unsent plan / stale question cannot become Current focus

Regression blocks D1-A / D1-A/B / D1-C in `test-di2-continuous-understanding-upgrade.ts`:

- Unsent `adaptive_ask_plan` + `next_question_plan` + layer + open Needs → all three fields null.
- Stale `last_sent_question` + newer user + natural Assistant → null.
- Old formal Assistant before latest user → null.
- Natural-only / system-status / marker↔provenance conflict → null.

### SSOT `collection_cluster` grouping (not label regex)

- Removed `classifyStillNeedGroup(label)` keyword regex.
- `need_details` now carries `need_id`, `dir_id`, `collection_cluster` via `resolveUiCollectionCluster()`.
- `buildStillNeedGroups()` consumes detail objects with resolved cluster.
- D1-E uses English labels without goal/outcome/risk/constraint/want/bear cue words; groups still follow SSOT clusters; DIR-only and unmatched → topic_specific / neutral face.

### Natural response vs system status remain distinct

- Projection never infers kind from content or `?`.
- Formal projection requires marker **and** `assistant_formal_question` provenance.
- D1-D also covers both `di2_natural_reply_displayed` and `di2_authorized_ask_displayed` true: formal field projects; natural meta left untouched.
- Chat bubble content/provenance finalize path unchanged.

---

## 4. Verification (this implementation session)

```text
node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di2-continuous-understanding-upgrade.ts
  → ALL continuous understanding upgrade checks passed (exit 0)
  → includes C1/P1–P3/U1/U2 + D1-A…E

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-understanding-context-integrity.ts
  → 11 passed, 2 failed (exit 1)
  → FAIL 6) Profile shapes: TypeError ganzhi (pre-existing; projector/profile path)
  → FAIL 10) Goal-change source assert projectPersonalProfileForUser(input.profile) (pre-existing source-shape check)
  → Not caused by D1 UI projection files

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-understanding-gate-summary-layout.ts
  → test-understanding-gate-summary-layout: ok (exit 0)

pnpm exec tsc --noEmit -p tsconfig.json
  → exit 0

pnpm build
  → exit 0 (Next build completed)
  → note: build regenerated public/sw.js; restored from HEAD to baseline hash

git diff --check -- <D1 files>
  → exit 0

public/sw.js SHA-256
  before: CA33D7DEB77ED8CDA09A029585EE6670A5054C08F05630405BEDFF3EAD13844B
  after restore: CA33D7DEB77ED8CDA09A029585EE6670A5054C08F05630405BEDFF3EAD13844B
```

---

## 5. Confirmations

1. Primary authorization and provenance finalization code were **not** modified.
2. `public/sw.js` is **unchanged** at the recorded SHA-256.
3. No real model / Luna / OpenRouter / Live E2E calls; no deployment.
4. Reasoning effort remains **high**; Phase E not started.

---

## 6. Unresolved / next

1. D1 Code Review **PASS** (FU2-FU1). Live Model E2E **NOT RUN**.
2. Pre-existing `test-understanding-context-integrity` FAIL 6 / FAIL 10 — out of D1 scope.
3. Original D1 instruction: after D1 review PASS, Phase E is real performance measurement and tiering evaluation, and only under a **separate instruction**. This receipt does **not** start Phase E.
4. D1 code remains uncommitted / unpushed.

**STOP.**
