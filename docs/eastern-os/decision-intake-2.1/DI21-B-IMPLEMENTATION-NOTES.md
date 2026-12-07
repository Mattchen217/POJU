# DI21-B · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-B Full adaptive-turn integration + **DI21-B-FU1..FU7** |
| **DI21-B Implementation HEAD** | `5488ad13399e5c0fba0d0e4181acf02c854e5a90` |
| **DI21-B tip (receipt fix)** | `4896211f1b1e781f1e0d33d45f0cc3c060cd2ad4` |
| **FU1 Implementation HEAD** | `4085e73ecf1872fa5c56699ac08422a941ec5784` |
| **FU1 Receipt / Final Tip** | `3cd73644278a26f437c52d3583ca85cde3b8b24a` |
| **FU2 Start HEAD** | `3cd73644278a26f437c52d3583ca85cde3b8b24a` |
| **FU2 Implementation HEAD** | `6013c542df4f0dc4d09899fe2cbd38bf5f3d113d` |
| **FU2 Receipt / Final Tip** | `a555ba1b132a98a598414b2a2060e14b39d86c74` |
| **FU3 Start HEAD** | `a555ba1b132a98a598414b2a2060e14b39d86c74` |
| **FU3 Implementation HEAD** | `b95a5e0b079d3ecdbbd3367b9845bac1b7d21a80` |
| **FU3 Receipt / Final Tip** | `c607f7ad4d4b3e84fae991431842563cf3c60a60` |
| **FU4 Start HEAD** | `c607f7ad4d4b3e84fae991431842563cf3c60a60` |
| **FU4 Implementation HEAD** | `704261defb78ed6819903c7831261a3d13cd50d0` |
| **FU4 Receipt / Final Tip** | `f88da2956e2c5dc0f3d82f86a580d9b13ac10381` |
| **FU5 Start HEAD** | `f88da2956e2c5dc0f3d82f86a580d9b13ac10381` |
| **FU5 Implementation HEAD** | `12deb75e2b80e4e39c36922afb5fbee5266f96ad` |
| **FU5 Receipt / Final Tip** | `89bc6291d0029db404cf61fe47c9cb065b5a65bd` |
| **FU6 Start HEAD** | `89bc6291d0029db404cf61fe47c9cb065b5a65bd` |
| **FU6 Implementation HEAD** | `6d9c9c602b1d6b0403bf780b0fb64842aa745959` |
| **FU6 Receipt / Final Tip** | `c540ce305cd8b987c80da55836415847e2404204` |
| **FU7 Start HEAD** | `c540ce305cd8b987c80da55836415847e2404204` |
| **FU7 Implementation HEAD** | `363f02dd06355512d03d35ae69f1b4eb3639bdd8` |
| **FU7 Receipt / Final Tip** | _(this docs receipt commit; ≠ Implementation HEAD)_ |
| **Normative** | TURN-ORCHESTRATION · PRIMARY-QA-MODEL-CONTRACT · JOINT-SCHEMA |

---

## 1. Route / flow matrix

| Route | Entry / caller | Primary eligible? | Legacy model today (pre-B) | DC write? | Blueprint / control mutate? | Normal assistant reply? | `question_preferences`? | Later Personal Analysis (DI21-D)? |
|---|---|---|---|---|---|---|---|---|
| Ordinary collecting | `runAdaptiveQuestionTurn` ← collecting-dc-turn / handleUserMessage | **Yes** | None (Primary since A) | Yes (C1) | Band activate only | Yes | Yes (post-DC revalidate) | Yes if chart usable |
| Init-only first ask | `runAdaptiveQuestionTurn({ init_only })` ← fresh-session-bootstrap | **Yes** (enrich Primary) | None | No answer write | Ensure BP | Yes | Yes | Yes if chart usable |
| Intake control: `goal_change` target unresolved | `handlePendingIntakeControlTurn` | **Yes** (semantic extract) | `interpretAnswerWithModel` → **migrated to Primary** | No (target only) | No until confirm | Control confirm UI | No (cleared) | No |
| Intake control: `goal_change` confirm / decline | same | **No** (deterministic `parseGoalChangeConfirmation`) | None | Confirm → C1 via `applyConfirmedGoalChange` | Yes on confirm | Control / resume | No | No |
| Intake control: `insight_mismatch` | same | **Yes** | legacy interpret → **Primary** | Yes | Control status | May resume ordinary → enrich | Yes if resumes ordinary | If resumes ordinary + chart |
| Intake control: `unresolved_aspect` | same | **Yes** | legacy interpret → **Primary** | Yes | Control status | Same | Same | Same |
| Pending answer resolution / bind | `handlePendingAnswerResolutionTurn` | **No** | None (parseChoice / bind) | Yes (bind) | No | Clarification plan | No | No |
| Conflict clarification | `handleConflictClarificationAnswer` | **No** | None (`resolveConflictChoice`) | Yes on explicit choice | Conflict lifecycle | Re-present / next plan | No | No |
| Off-topic / invalid / protection | intake protection + early return | Primary may classify off-topic on ordinary path; protection locks skip model | — | No | Protection state | Reask / lock | Cleared | No |
| Idempotent replay / `turn_already_mapped` / C1 `idempotent_skip` | ordinary + intake-control | **No new Primary** when DC already has `source_turn_id` (preflight); C1 race may have called once then cleared | — | No new write | — | Prior ask | No | No |
| DC persist fail / throw | ordinary / control | Primary may have run; output cleared | — | No | — | Error | No | No |

---

## 2. Primary call counts (eligible)

| Flow | Primary | Legacy interpret | Legacy Understanding |
|---|---|---|---|
| Ordinary collecting | **1** | **0** | **0** |
| Init-only | **1** | **0** | **0** |
| Intake semantic (`goal_change` target / insight / unresolved) | **1** | **0** | **0** |
| Goal-change confirm/decline | **0** | **0** | **0** |
| Pending bind / conflict choice | **0** | **0** | **0** |
| Committed turn replay (DC already has `source_turn_id`) | **0** (preflight before pending/control) | **0** | **0** |
| C1 `idempotent_skip` race | **1** then clear; no enrich | **0** | **0** |
| Terminal uncertainty after discarded Primary | **1** total (no second generation) | **0** | **0** |
| Primary JSON fail | **1** failed, no repair | **0** | **0** |

---

## 3. DI21-B-FU2 fixes

### P1 — `turn_already_mapped` preflight before Primary

`runAdaptiveQuestionTurnInner()` now runs `ordinarySourceTurnAlreadyApplied()` **before** active pending intake-control / pending-bind branches that may call Primary.

- Same `source_turn_id` already on inbound DC → authoritative replay, **Primary=0**, no Understanding overlay.
- Preserves C1 `idempotent_skip` race: Primary may have run once; output discarded; authority retained.

### P1 — Post-write legal candidates

`buildIntakeCandidatesFromDc` now excludes DIRs that are **answered-for-intake** (unverified / unknown / declined roles), not only `known` / `n_a`. Gate and Primary preference revalidation share this builder.

Preference lists after enrich keep **only** post-write legal prefs (full list filter, not just reorder).

When all prefs die post-write, `response_text` falls back to the code Gate plan (avoids agent concatenating divergent Primary reply + plan).

### P1 — M1 regression closure (79 → 0)

| Class | Tests (representative) | Original assertion / failure | Cause | Resolution | Evidence |
|---|---|---|---|---|---|
| A. Dual-question concat | M1-02/03, M1-04, M1-06, Case A | `asst === plan` but asst had STATUS-QUO+CONSTRAINTS | Agent appended Gate ask onto divergent Primary `model_response_text` | Prefer authorized plan alone when Primary reply ≠ plan; empty-pref enrich uses Gate wording | M1 **189 PASS** |
| B. Conflict layer filter | Case G + N…Z25 | `must emit clarification plan` / `last_sent must bind conflict` | Open conflict DIRs filtered by intake layer → no CF plan | Conflict-state DIRs bypass layer filter in `planFromState` / legal candidates | same |
| C. Pending/control → readiness | FU1–FU9 pending/role/defpatch/goal/insight | Assistant showed `【理解确认】` while pending existed | Clarification CAS reserve/attach failure collapsed to readiness; `closeBlockedClarifications` could budget-close binds | Keep clarification ask on CAS skip; attach last_sent; do not budget-close pending-bind/control | same |
| D. Idempotent replay | Case F, FU8-D2 | Replay showed readiness or mismatched placeholder | `alreadySentPlan` path used readiness | Re-present `last_sent.question_text` | same |
| E. Fixture / Primary-era assert | M1-08, Case H, static agent, FU8-D2 wording | Layer/plan null; `attachAuthorizedAssistantQuestion` in agent.ts | Timing/layer + static path drift | Update asserts to Primary-era equivalents; keep safety/bind checks | same |
| F. Fail-closed bridge | Case D invalid JSON | Non-draft interpret healed to deterministic success | `primaryQaHookFromInterpret` fallback | Pass through raw/non-draft for parse fail-closed | same |
| G. Preference bridge | Multi-pref ordering | Single `selected_candidate_id` only | Bridge now builds ordered legal prefs + current-sent-first for ordinary | `test-answer-interpretation-hook.ts` | same |

**Not weakened:** DC permissions, conflict bind, budget, scope, replay idempotency, fail-closed interpretation.

### P2 — DI21-B integration tests

| Case | Assert |
|---|---|
| C1 `idempotent_skip` | Primary=1; authority revision/sentinel retained; no enrich |
| `turn_already_mapped` | **Primary=0**; DC/Understanding/control not overwritten |
| All prefs illegal | Prefs legal at call; all illegal post-write; plan ≠ pref wording; prefs list empty of illegals |
| Same-turn first→second | Real option invalidation; second wins |

### P2 — Document receipt

| Field | SHA |
|---|---|
| FU1 Implementation HEAD | `4085e73ecf1872fa5c56699ac08422a941ec5784` |
| FU1 Receipt / Final Tip | `3cd73644278a26f437c52d3583ca85cde3b8b24a` |
| FU2 Start | `3cd73644278a26f437c52d3583ca85cde3b8b24a` |
| FU2 Implementation HEAD | `6013c542df4f0dc4d09899fe2cbd38bf5f3d113d` |
| FU2 Receipt / Final Tip | _(this docs receipt commit; ≠ Implementation HEAD)_ |

---

## 4. Deterministic paths (intentionally no Primary)

- Conflict finite-choice + `clarifyConflict`
- Pending role / certainty / constraint / definition-patch choice parsers
- Goal-change explicit confirm / decline
- Intake protection lockout / terminate / expire
- Idempotent / inactive pending / control replay
- Uncertain control attempts (`isControlClarificationUncertain`) without semantic interpret

---

## 5. Legacy call sites

| Symbol | Production adaptive orchestration | Status |
|---|---|---|
| `generatePrimaryQaTurn` | Ordinary, init enrich, intake-control semantic | **Active** |
| `interpretAnswerWithModel` | Removed from adaptive-turn | **Not called** from adaptive-turn |
| `generateDecisionUnderstandingTurn` | Not called from adaptive-turn | Retained for legacy scripts / exports |
| Test bridge | `primaryQaHookFromInterpret` | Ordered prefs + fail-closed non-draft passthrough |

---

## 6. Test coverage matrix (FU2)

| Case | Suite / evidence |
|---|---|
| Same-turn post-DC first→second | `test-di21-b-adaptive-turn-integration` PASS |
| All prefs illegal → code plan | same PASS |
| Intake semantic / goal / terminal | same PASS |
| C1 skip + turn_already_mapped Primary=0 | same PASS |
| FU2 concurrency / skip / replay | `test-di21-a-fu1-primary-production-path` |
| M1 production adaptive loop | **189 PASS / 0 FAIL** (mocked Primary orchestration + static asserts; **not** live Luna E2E) |

---

## 7. Delivery receipt (FU2)

| Field | Value |
|---|---|
| Start HEAD | `3cd73644278a26f437c52d3583ca85cde3b8b24a` |
| Implementation HEAD | `6013c542df4f0dc4d09899fe2cbd38bf5f3d113d` |
| Receipt / Final Tip | `a555ba1b132a98a598414b2a2060e14b39d86c74` |
| Parent | `3cd73644278a26f437c52d3583ca85cde3b8b24a` |
| `public/sw.js` | Untouched |
| Model / Provider / High | Unchanged |
| DI21-C/D/E | **Not started** |

---

## 8. Executed regression results (FU2)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-b-adaptive-turn-integration` | mocked Primary orchestration | PASS (14/14) |
| `test-di21-primary-qa-single-call` | schema / static | PASS |
| `test-di21-a-fu1-primary-production-path` | mocked / path | PASS |
| `test-di2-understanding-adaptive-engine-alignment` | mocked | PASS |
| `test-di2-understanding-answer-interpretation-context` | mocked | PASS |
| `test-di2-feature-landing-main-path` | mocked | PASS |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E.

---

## 9. DI21-B-FU3 — Effective plan authorization

| Field | Value |
|---|---|
| Start HEAD | `a555ba1b132a98a598414b2a2060e14b39d86c74` |
| Implementation HEAD | `b95a5e0b079d3ecdbbd3367b9845bac1b7d21a80` |
| Receipt / Final Tip | `c607f7ad4d4b3e84fae991431842563cf3c60a60` |
| Parent | `a555ba1b132a98a598414b2a2060e14b39d86c74` |

### Fixes

1. **P1** — `resolveEffectiveAskPlan()` (`lib/poju/decision-intake/resolve-effective-ask-plan.ts`):
   - Prefer turn-returned `plan`.
   - Pending answer-resolution / intake-control clarification plans only while `isActive*`.
   - `next_question_plan` only when `readiness.can_ask !== false` **and** `plan_id` matches `last_sent_question` or current `adaptive_ask_plan`.
   - Wired into `agent.ts` and `collecting-dc-turn.ts` so orphan `authorized_question` cannot suppress readiness confirm.
2. **P2** — M1 turn-3 readiness stop must assert user-visible `【理解确认】`; no longer accepts `can_ask === false` alone; does not treat leftover `next_question_plan` / `last_sent` as authorized plan text.

### Regression (FU3)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-di21-primary-qa-single-call` | schema / static | PASS |
| `test-di21-a-fu1-primary-production-path` | mocked / path | PASS (7/7) |
| Understanding alignment / context / feature-landing | mocked | PASS |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E.

`public/sw.js` untouched · model/Provider/High unchanged · DI21-C/D/E **not started**.

---

## 10. DI21-B-FU4 — Authorized ask text validation

| Field | Value |
|---|---|
| Start HEAD | `c607f7ad4d4b3e84fae991431842563cf3c60a60` |
| Implementation HEAD | `704261defb78ed6819903c7831261a3d13cd50d0` |
| Receipt / Final Tip | `f88da2956e2c5dc0f3d82f86a580d9b13ac10381` |
| Parent | `c607f7ad4d4b3e84fae991431842563cf3c60a60` |

### Fixes

1. **P1** — `resolveAuthorizedAskBubble()` is the sole collecting-ask bubble SSOT in `agent.ts`:
   - `authorized_question` may only confirm a plan match; never shown when `assertQuestionMatchesPlan` fails.
   - Fall back is always validated `plan.question_text`.
   - Empty / invalid plan question → fail-closed system bubble (not unverified text).
   - Primary `model_response_text` kept only when it embeds the full plan ask.
2. **P1/P2 tests** — `test-di21-b-fu4-authorized-ask-bubble.ts` + `test-di21-b-fu4-resolve-effective-ask-plan.ts` (mocked / static).

### Regression (FU4)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-di21-primary-qa-single-call` | schema / static | PASS |
| `test-di21-a-fu1-primary-production-path` | mocked / path | PASS (7/7) |
| Understanding alignment / context / feature-landing | mocked | PASS |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| `test-di21-b-fu4-resolve-effective-ask-plan` | mocked / static | PASS (12/12) |
| `test-di21-b-fu4-authorized-ask-bubble` | mocked / static | PASS (7/7) |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-C/D/E **not started**.

---

## 11. DI21-B-FU5 — Plan ask self-validity + single-ask Primary

| Field | Value |
|---|---|
| Start HEAD | `f88da2956e2c5dc0f3d82f86a580d9b13ac10381` |
| Implementation HEAD | `12deb75e2b80e4e39c36922afb5fbee5266f96ad` |
| Receipt / Final Tip | `89bc6291d0029db404cf61fe47c9cb065b5a65bd` |
| Parent | `f88da2956e2c5dc0f3d82f86a580d9b13ac10381` |

### Fixes

1. **P1** — `assertPlanQuestionTextValid(plan)` replaces tautological `assertQuestionMatchesPlan(planText, plan)`.
   - Ordinary plans must anchor to DIR / `expected_info` / `missing_info` / role-focus stem.
   - Non-empty >16-char weather-style asks with unrelated targets → `plan_question_target_mismatch` fail-closed.
   - Deterministic pending clarification / intake-control plans: non-empty code-owned wording is enough.
2. **P1** — `renderAuthorizedAskAssistantBubble` + `M1_ASK_FAIL_CLOSED_BUBBLE`: invalid plan → `【系统】…` only; never `【理解确认】` / authQ / Primary residue.
3. **P1** — `primaryReplyHasSecondInvestigationQuestion`: Primary may keep elaboration without a second `？`/`?`; a second investigation question falls back to plan ask only.
4. **Tests** — `test-di21-b-fu5-plan-ask-validity.ts` (mocked / static).

### Regression (FU5)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-di21-primary-qa-single-call` | schema / static | PASS |
| `test-di21-a-fu1-primary-production-path` | mocked / path | PASS (7/7) |
| Understanding alignment / context / feature-landing | mocked | PASS |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| `test-di21-b-fu4-resolve-effective-ask-plan` | mocked / static | PASS (12/12) |
| `test-di21-b-fu4-authorized-ask-bubble` | mocked / static | PASS (7/7) |
| `test-di21-b-fu5-plan-ask-validity` | mocked / static | PASS (7/7) |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-C/D/E **not started**.

---

## 12. DI21-B-FU6 — Primary second-ask before/after plan

| Field | Value |
|---|---|
| Start HEAD | `89bc6291d0029db404cf61fe47c9cb065b5a65bd` |
| Implementation HEAD | `6d9c9c602b1d6b0403bf780b0fb64842aa745959` |
| Receipt / Final Tip | `c540ce305cd8b987c80da55836415847e2404204` |
| Parent | `89bc6291d0029db404cf61fe47c9cb065b5a65bd` |

### Fixes

1. **P1** — `primaryReplyHasSecondInvestigationQuestion` now inspects text **before and after** the single plan-ask embed (ZH `？` / EN `?`). Duplicate embeds fail closed.
2. **Tests** — `test-di21-b-fu6-single-ask-primary.ts` covers before / after / both / elaboration-only (mocked / static).

### Regression (FU6)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-di21-primary-qa-single-call` | schema / static | PASS |
| `test-di21-a-fu1-primary-production-path` | mocked / path | PASS (7/7) |
| Understanding alignment / context / feature-landing | mocked | PASS |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| `test-di21-b-fu4-resolve-effective-ask-plan` | mocked / static | PASS (12/12) |
| `test-di21-b-fu4-authorized-ask-bubble` | mocked / static | PASS (7/7) |
| `test-di21-b-fu5-plan-ask-validity` | mocked / static | PASS (7/7) |
| `test-di21-b-fu6-single-ask-primary` | mocked / static | PASS (11/11) |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-C/D/E **not started**.

---

## 13. DI21-B-FU7 — Close alreadySentPlan last_sent text bypass

| Field | Value |
|---|---|
| Start HEAD | `c540ce305cd8b987c80da55836415847e2404204` |
| Implementation HEAD | `363f02dd06355512d03d35ae69f1b4eb3639bdd8` |
| Receipt / Final Tip | _(this docs receipt commit; ≠ Implementation HEAD)_ |
| Parent | `c540ce305cd8b987c80da55836415847e2404204` |

### Fixes

1. **P1** — `alreadySentPlan` re-present uses validated `plan.question_text` only; never prefers divergent `last_sent_question.question_text` for the same `plan_id`.
2. **Test** — `test-di21-b-fu7-already-sent-bubble.ts` drives real `handleUserMessage` via `__testOnlyCollectingDcTurn` (mocked / static; not live Luna E2E).

### Regression (FU7)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-di21-primary-qa-single-call` | schema / static | PASS |
| `test-di21-a-fu1-primary-production-path` | mocked / path | PASS (7/7) |
| Understanding alignment / context / feature-landing | mocked | PASS |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| `test-di21-b-fu4-resolve-effective-ask-plan` | mocked / static | PASS (12/12) |
| `test-di21-b-fu4-authorized-ask-bubble` | mocked / static | PASS (7/7) |
| `test-di21-b-fu5-plan-ask-validity` | mocked / static | PASS (7/7) |
| `test-di21-b-fu6-single-ask-primary` | mocked / static | PASS (11/11) |
| `test-di21-b-fu7-already-sent-bubble` | mocked handleUserMessage path | PASS (1/1) |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-C/D/E **not started**.
