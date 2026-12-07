# DI21-B · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-B Full adaptive-turn integration |
| **Baseline** | `39a2f81e` (DI21-A-FU2 PASS) |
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
| Idempotent replay / `turn_already_mapped` / C1 `idempotent_skip` | ordinary path guards | **No** (pre-Primary short-circuit / clear) | — | No new write | — | Prior ask | No | No |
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
| Committed turn replay | **0** | **0** | **0** |
| Primary JSON fail | **1** failed, no repair | **0** | **0** |

---

## 3. Deterministic paths (intentionally no Primary)

- Conflict finite-choice + `clarifyConflict`
- Pending role / certainty / constraint / definition-patch choice parsers
- Goal-change explicit confirm / decline
- Intake protection lockout / terminate / expire
- Idempotent / inactive pending / control replay
- Uncertain control attempts (`isControlClarificationUncertain`)

Reason: finite-choice / authority machines must not be model-classified.

---

## 4. Legacy call sites

| Symbol | Production adaptive orchestration | Status |
|---|---|---|
| `generatePrimaryQaTurn` | Ordinary, init enrich, intake-control semantic | **Active** |
| `interpretAnswerWithModel` | Removed from `handlePendingIntakeControlTurn` | **Not called** from adaptive-turn production path |
| `generateDecisionUnderstandingTurn` | Not called from adaptive-turn | Retained for legacy scripts / exports only |
| `understandingResponseModel` hook | Unused on DI2.1 ordinary/control | Test remnant |

---

## 5. Post-DC candidate revalidation sequence

1. Primary runs on **pre-write** legal set + materials.  
2. `answer_interpretation` → AnswerEvent → deterministic DC apply → C1 persist.  
3. Enrich uses **post-write** `result.session` → `buildLegalCandidatesForUnderstanding`.  
4. `pickPreferenceAfterDcUpdate(prefs, postLegalIds, readinessCanAsk)`.  
5. Illegal prefs dropped (empty → keep code-owned plan / stop).  
6. `continueEnrichAfterPrimary` rebuilds plan from selected legal candidate + model wording.  
7. No third LLM.

---

## 6. Authority boundaries (unchanged)

- DC / C1 / CAS: code  
- Blueprint / DIR lifecycle / goal-change apply: code after explicit confirm  
- Readiness / budget / Gate: code  
- Candidate legality: code post-write  
- Model: interpretation + understanding suggestion + preference order + wording only  

---

## 7. Privacy

Primary USER continues to strip `personal_profile`, chart structured/ziwei, and PPI. Personal Feature Analysis is **out of scope** for DI21-B.

---

## 8. Test coverage matrix

| Case | Suite |
|---|---|
| Ordinary Primary=1 / legacy=0 / USER isolation | `test-di21-a-fu1-primary-production-path` + `test-di21-b-adaptive-turn-integration` |
| Post-DC first pref illegal → second wins | `test-di21-b-adaptive-turn-integration` |
| All prefs illegal → code plan / no crash | same |
| Intake insight → Primary not interpret | same |
| Goal-change confirm → Primary=0 | same |
| FU2 concurrency / skip / replay | `test-di21-a-fu1-primary-production-path` |
| Known A2 page03 baseline | `test-di2-report-driven-intake-r1` (report separately; do not “fix” in B) |
| M1 adaptive loop (conflict/pending bulk) | `test-m1-production-adaptive-question-loop` — **baseline debt after DI21-A**: suite still injects `interpretAnswerModel` / static-expects `interpretAnswerWithModel`+`openRouterChatCompletion`; ordinary Primary path ignores legacy hook. Not “fixed green” by DI21-B; do not treat as B regression |

---

## 9. Delivery receipt

| Field | Value |
|---|---|
| Start HEAD | `39a2f81ef14d79550751c493f98e3c6ac19b8cdf` |
| Final HEAD | `baaba36e24832f83b6a6532ad28f1e975f7c52af` |
| Parent | `39a2f81ef14d79550751c493f98e3c6ac19b8cdf` |
| Changed files | `adaptive-turn.ts`, `primary-qa-model.ts`, `DI21-B-IMPLEMENTATION-NOTES.md`, `README.md`, `test-di21-b-adaptive-turn-integration.ts` |
| `public/sw.js` | Untouched |
| Model / Provider / High | Unchanged (`openai/gpt-6-luna-pro` via existing `callQaGptLunaJson` / Azure High) |
| Primary call count | Ordinary/init/intake-semantic=1; goal confirm/pending/conflict/replay=0 — see §2 + B suite |
| Legacy model calls | `interpretAnswerWithModel` removed from adaptive-turn intake control; modules retained for non-DI2.1/scripts |
| Candidate revalidation | `pickPreferenceAfterDcUpdate` post-C1; B suite PASS |
| Conflict / pending / goal-change | Goal confirm Primary=0 PASS; insight Primary=1 PASS; conflict/pending remain deterministic (no Primary added) |
| C1 / concurrency / replay | FU2 suite 7/7 PASS |
| `tsc --noEmit` | PASS |
| Regression suites | See §10 executed results |
| Production build | PASS |
| Vercel | Push to `origin/main` triggers deploy; status reported after push |
| Known A2 baseline failure | Separate — do not claim PASS |
| DI21-C/D/E | Not started |

---

## 10. Executed regression results (this unit)

| Suite | Result |
|---|---|
| `tsc --noEmit` | PASS |
| `test-di21-b-adaptive-turn-integration` | PASS (5/5) |
| `test-di21-primary-qa-single-call` | PASS |
| `test-di21-a-fu1-primary-production-path` (FU2) | PASS (7/7) |
| `test-di2-understanding-adaptive-engine-alignment` | PASS (7/7) |
| `test-di2-understanding-answer-interpretation-context` | PASS (10/10) |
| `test-di2-feature-landing-main-path` | PASS (22) |
| `test-m1-production-adaptive-question-loop` | FAIL count high — DI21-A legacy-hook / static baseline debt (see §8) |
| Production build | PASS |
