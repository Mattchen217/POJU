# DI21-B · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-B Full adaptive-turn integration + **DI21-B-FU1** lifecycle closure |
| **DI21-B Implementation HEAD** | `5488ad13399e5c0fba0d0e4181acf02c854e5a90` |
| **DI21-B tip (receipt fix)** | `4896211f1b1e781f1e0d33d45f0cc3c060cd2ad4` |
| **FU1 start** | `4896211f1b1e781f1e0d33d45f0cc3c060cd2ad4` |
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
| Idempotent replay / `turn_already_mapped` / C1 `idempotent_skip` | ordinary + intake-control | **No** (clear Primary; `idempotent_replay`) | — | No new write | — | Prior ask | No | No |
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
| Committed turn replay / C1 skip / turn_already_mapped | **0** new (may have run before skip; cleared; no enrich) | **0** | **0** |
| Terminal uncertainty after discarded Primary | **1** total (no second generation) | **0** | **0** |
| Primary JSON fail | **1** failed, no repair | **0** | **0** |

---

## 3. DI21-B-FU1 lifecycle fixes

### Request-scoped Primary state

```ts
type Di21PrimaryRequestScope = {
  primaryOutput: PrimaryQaModelOutput | null;
  invoked: boolean; // true after generatePrimaryQaTurn attempted
};
```

- `stashPrimaryOutput` / `discardPrimaryOutput` / `markPrimaryInvoked`
- Enrich **must not** call Primary again when `invoked === true` even if `primaryOutput` was cleared
- Init-only still invokes once when `invoked === false`

### Intake-control C1 / already-mapped

`applyAndPersistIntakeControlAnswer` now returns:

- `kind: "committed"`
- `kind: "idempotent_replay"` (`idempotent_skip` | `turn_already_mapped`)
- `kind: "no_dc_write"`
- `ok: false` persist failure

Replay paths: clear Primary, return `idempotentOrdinaryReplayResult` — **no ordinary enrich**, no overlay of losing request Understanding onto authoritative session.

### Post-DC candidate revalidation

Unchanged sequence; FU1 tests now prove **same-turn** invalidation:

1. ≥2 candidates legal at Primary call (`legalAtCall`)
2. Primary prefers first (option DIR)
3. AnswerEvent writes option fact
4. Post-write legal drops first; second selected with its wording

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
| Test bridge | `primaryQaHookFromInterpret` in `test-answer-interpretation-hook.ts` | Maps per-test `interpretAnswerModel` drafts into Primary |

---

## 6. Test coverage matrix (FU1)

| Case | Suite / evidence |
|---|---|
| Same-turn post-DC first legal pref → second | `test-di21-b-adaptive-turn-integration` PASS |
| All prefs illegal → code plan, Primary=1 | same PASS |
| Insight / unresolved Primary=1 | same PASS |
| Goal target extract Primary=1; no BP mutate | same PASS |
| Goal confirm/decline Primary=0 | same PASS |
| Terminal discard → Primary exactly 1 | same PASS |
| Intake C1 `idempotent_skip` / `turn_already_mapped` | same PASS |
| FU2 concurrency / skip / replay | `test-di21-a-fu1-primary-production-path` 7/7 |
| M1 static DI2.1 Primary path | PASS (updated asserts) |
| M1 behavioral suite | **110 PASS / 79 FAIL** — see §11 (not claimed green) |
| Known A2 page03 baseline | Separate — do not claim PASS |

---

## 7. Delivery receipt (FU1)

| Field | Value |
|---|---|
| Start HEAD | `4896211f1b1e781f1e0d33d45f0cc3c060cd2ad4` |
| Final HEAD | `4085e73ecf1872fa5c56699ac08422a941ec5784` |
| Parent | `4896211f…` |
| Changed files | See commit |
| `public/sw.js` | Untouched |
| Model / Provider / High | Unchanged |
| DI21-C/D/E | Not started |

---

## 8. Executed regression results (FU1)

| Suite | Result |
|---|---|
| `tsc --noEmit` | PASS |
| `test-di21-b-adaptive-turn-integration` | PASS (14/14) |
| `test-di21-primary-qa-single-call` | PASS |
| `test-di21-a-fu1-primary-production-path` (FU2) | PASS (7/7) |
| `test-di2-understanding-adaptive-engine-alignment` | PASS (7/7) |
| `test-di2-understanding-answer-interpretation-context` | PASS (10/10) |
| `test-di2-feature-landing-main-path` | PASS (22) |
| `test-m1-production-adaptive-question-loop` | **110 PASS / 79 FAIL** (see §11) |
| Production build | PASS |

---

## 11. M1 suite status after FU1 fixture migration

**Updated (PASS):**

- Static: adaptive-turn uses `generatePrimaryQaTurn`; no `interpretAnswerWithModel(` / no dual Understanding call
- Static: Answer Interpretation + Primary use `callQaGptLunaJson`; no raw OpenRouter key/fetch
- `mergeAnswerInterpretationTestHooks` bridges per-test `interpretAnswerModel` drafts into `primaryQaModel`

**Remaining FAIL (79)** — examined, not labeled “untouched baseline debt”:

Root pattern: Primary runs **pre-write** with the then-legal set; post-write Gate next question / conflict bind expectations in M1 were written for Understanding that ran **post-write** with the Gate plan already chosen. Offline deterministic Primary prefs + post-DC revalidation therefore diverge from historical Gate-next wording and conflict `last_sent` binds on many multi-turn cases.

Representative fails:

- `M1-02/03`, `M1-04`, `M1-06`, `M1-08` — next ask is STATUS-QUO Gate wording vs expected CONSTRAINTS/options
- `M2.4-R1 Case G/H` + FU2–FU6 conflict choice matrix (`Case N`…`Z25`) — `last_sent must bind conflict`
- Several FU8/FU9 goal/insight scheduling cases still fail on control presentation / replay expectations
- `M1-static agent … attachAuthorizedAssistantQuestion` — separate stale agent static assert

FU1 does **not** weaken those behavioral assertions. Full M1 green needs a follow-up fixture that simulates post-write Gate ranking inside deterministic Primary prefs (or M1 expectations updated to Primary-era next-ask rules) — out of narrow FU1 lifecycle scope once P1 replay/duplicate-call fixes and DI21-B integration tests are closed.
