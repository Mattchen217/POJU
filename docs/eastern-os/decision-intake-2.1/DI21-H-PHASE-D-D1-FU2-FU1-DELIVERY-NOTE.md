# DI21-H Phase D — D1-FU2-FU1 Delivery Note

**Final status:** `D1-FU2-FU1 CODE REVIEW PASS`

| Gate | Result |
|------|--------|
| Independent Source Review | **PASS** |
| Live Model E2E | **NOT RUN** |
| Offline tests | Passed in the FU2-FU1 implementation session; this is **not** live-model verification |
| Commit / push / deploy | **none** — Code Review PASS does not mean the work is on `origin/main` |

D1 formal-question display binding is closed at the code-review layer:

- Agent tracks the actual displayed ask plan.
- Finalizer independently preserves authorization/display facts and plan-binding evidence.
- Stale plan ID and legacy association metadata are removed.
- UI projection fails closed when current-turn plan binding cannot be proven.
- Historical legacy association remains supported under its strict `turn_id` condition.

Do **not** treat offline PASS as Live Model E2E PASS. Do **not** start Phase E from this note.

---

## Git status

| Field | Value |
|-------|-------|
| **Start HEAD** | `783113f9d1f21b19545b45ab7ca6e43882693453` |
| **Current HEAD** | `783113f9d1f21b19545b45ab7ca6e43882693453` (uncommitted D1 → FU2-FU1 work) |
| **Branch** | `main` |
| **`origin/main` tip** | `783113f9d1f21b19545b45ab7ca6e43882693453` |
| **Commit / push / deploy** | **none** |
| **Live / Luna / OpenRouter** | **0** |
| **`public/sw.js` SHA256** | `CA33D7DEB77ED8CDA09A029585EE6670A5054C08F05630405BEDFF3EAD13844B` (build regen restored from HEAD) |

---

## Core fix

Formal-question **authorization / display facts** are independent of **plan-id association evidence**.

| Fact | Meaning | Missing / invalid plan id |
|------|---------|---------------------------|
| `authorizedAskDisplayed` | This turn actually displayed an authorized formal question | Unchanged (`true` if it was displayed) |
| `finalizePlanId` | UI can prove which plan that displayed question belongs to | `null` |
| `mark_audit_sent` | Follows actual authorized display | Still `true` when displayed |

Plan id remains UI association only. Missing proof fail-closes projection; it does **not** rewrite display, provenance, Primary `formal_ask`, or pending-audit promotion.

### 1. Agent finalize call (`lib/poju/agent.ts`)

`displayedAskPlanId` / `finalizePlanId` computation is unchanged. Finalize now passes:

```ts
authorized_ask_displayed: authorizedAskDisplayed,
authorized_ask_plan_id: finalizePlanId,
mark_audit_sent: authorizedAskDisplayed,
```

Removed:

- `authorizedAskDisplayed && finalizePlanId != null`
- `Boolean(authorizedAskDisplayed && finalizePlanId)`

Plan id is still taken only from the plan actually placed into final content. No refill from `adaptive_ask_plan` / `next_question_plan`.

### 2. Finalizer separation (`lib/poju/decision-intake/collecting-assistant-finalize.ts`)

FU2 strip/recompute of association keys is retained:

- Always drop prior `di2_authorized_ask_plan_id` and `m1_authorized_question`.
- Re-stamp those keys only when `authorized && formalBindingOk`.
- Authorized + missing/invalid plan id → association keys absent.

Restored authorization semantics:

- `formal_ask: "authorized"` when `authorized === true` (plan id is irrelevant).
- `pending_send` → `"rejected"` only when unauthorized.
- `conversation_provenance` and `di2_authorized_ask_displayed` follow `authorized`.
- Pending audit still promotes to `sent` on authorized display; plan id is not an extra promotion condition.

`formalBindingOk` now controls only `m1_authorized_question` and `di2_authorized_ask_plan_id`.

---

## Tests actually executed

Command:

```text
node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-h-phase-d-d1-fu2-formal-display-binding.ts
```

**Result: 23 passed, 0 failed, exit 0.**

### FU2 retained (not removed)

| Check | Result |
|-------|--------|
| resolveAuthorizedAskPlanIdForStamp rejects empty/whitespace, preserves raw valid id | PASS |
| A valid plan id overwrites stale id | PASS |
| B null plan id clears stale association | PASS |
| C omitted plan id clears stale association | PASS |
| D empty/whitespace plan id clears association | PASS |
| E unauthorized clears stale plan id and m1 | PASS |
| F natural-only does not keep stale association | PASS |
| stale meta + authorized without plan id → projection null | PASS |
| bound plan id projects exact last_sent text | PASS |
| legacy m1 path still requires matching turn_id | PASS |

### FU2-FU1 finalizer A–F

| Check | Result |
|-------|--------|
| **FU1-A** `authorized=true` + `plan_id=null`: display true, provenance `assistant_formal_question`, `formal_ask=authorized`, pending audit → sent, no association keys | PASS |
| **FU1-B** omitted `authorized_ask_plan_id`: same as A | PASS |
| **FU1-C** `""` / `" "` / `"\t"`: display facts kept, no association keys | PASS |
| **FU1-D** `authorized=false`: marker false, provenance not formal, pending_send rejected, stale keys cleared, pending audit not promoted | PASS |
| **FU1-E** A/B output + matching-looking old last_sent: projection `formal_question_sent` / `current_question` / `current_focus_label` all null; display marker and provenance remain true/formal | PASS |
| **FU1-F** valid plan id overwrite; projection only on exact `last_sent_question.plan_id` match | PASS |

### FU2-FU1 Agent runtime (`handleUserMessage` + `__testOnlyCollectingDcTurn`)

Each authorized branch asserts final body, `di2_authorized_ask_displayed`, `di2_authorized_ask_plan_id`, assistant metadata, `last_sent_question`, and projection.

| Branch | How executed | Result |
|--------|--------------|--------|
| ordinary attach | `handleUserMessage` runtime | PASS — plan id = `qp_fu2fu1_ordinary` |
| idempotent same-plan re-present | last_sent.plan_id matches, `can_ask !== false` | PASS — last_sent.turn_id unchanged |
| `plan_already_sent` | pending clarification + matching last_sent + `can_ask=false` | PASS |
| `keepClarificationAsk` | CAS reserve fail | PASS |
| guard reject | `remaining_hard_budget=0` | PASS — no formal display, last_sent unchanged, projection null |
| missing plan id association fail-closed | production finalizer → projection (see boundary below) | PASS — display facts remain, projection null |

Source-regex check of the uncoupled finalize call remains as an extra assertion; it is **not** described as runtime E2E.

---

## Regressions / typecheck / build

| Suite | Result |
|-------|--------|
| `scripts/test-di21-h-phase-d-d1-fu2-formal-display-binding.ts` | **23 passed, 0 failed (exit 0)** |
| `pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di2-continuous-understanding-upgrade.ts` | **ALL passed (exit 0)** |
| `pnpm exec tsx scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | **47 passed, 0 failed (exit 0)** |
| `pnpm exec tsc --noEmit -p tsconfig.json` | **exit 0** |
| `pnpm build` | **exit 0** (pre-existing iztro / `async_hooks` webpack warnings) |
| `git diff --check` | **exit 0** |

---

## Changed files this round

| Path | Change |
|------|--------|
| `lib/poju/agent.ts` | Uncouple `authorized_ask_displayed` / `mark_audit_sent` from plan id |
| `lib/poju/decision-intake/collecting-assistant-finalize.ts` | `formal_ask` follows authorization; association keys stay separate |
| `scripts/test-di21-h-phase-d-d1-fu2-formal-display-binding.ts` | FU1-A–F + runtime Agent branch coverage |
| `docs/eastern-os/decision-intake-2.1/DI21-H-PHASE-D-D1-FU2-FU1-DELIVERY-NOTE.md` | This note |
| `docs/eastern-os/decision-intake-2.1/DI21-H-PHASE-D-D1-FU2-FU1-SOURCE-REVIEW.diff` | Full review diff vs HEAD for this round’s source/test files |

Earlier D1 / FU1 / FU2 files remain in the uncommitted working tree and were not reopened.

---

## Full diff

See `docs/eastern-os/decision-intake-2.1/DI21-H-PHASE-D-D1-FU2-FU1-SOURCE-REVIEW.diff`.

The Agent / finalizer diffs vs HEAD also include retained FU2 plumbing (`displayedAskPlanId`, association-key strip). The FU2-FU1 semantic change is the uncoupled finalize arguments and restored `formal_ask` / provenance / audit rules.

---

## Unresolved boundary conditions

1. **Agent runtime cannot produce `authorizedAskDisplayed=true` with a missing/invalid plan id** without inventing a production-impossible path. Every current authorized Agent branch stamps `displayedAskPlanId = plan.plan_id` from the plan actually shown. Missing-id fail-closed association is therefore executed through the **same production finalizer + projection** Agent calls, with `authorized_ask_displayed=true` and `authorized_ask_plan_id=null`.
2. Live model / multilingual E2E was not run (instruction).
3. Pre-existing working-tree files outside this round were left untouched.
4. `pnpm build` regenerated `public/sw.js`; the file was restored from HEAD so the SHA matches the required unchanged hash.

---

## Independent review closeout

Independent Source Review of D1-FU2-FU1: **PASS**.

Live Model E2E: **NOT RUN**.

Offline suites executed during implementation remain implementation evidence only.

Working tree is still uncommitted on `main` at `783113f9`.

## Stop

`D1-FU2-FU1 CODE REVIEW PASS` · Live E2E **NOT RUN**

No commit. No push. No deploy. Phase E not started.
