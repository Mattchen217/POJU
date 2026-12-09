# DI21-H H4-A0 — Topic Semantic Recognition & Blueprint Rebuild Audit

**Stage:** H4-A0 audit (+ **H4-A0-FU1** B1/B2 accuracy correction). **Do not start H4-R1.**  
**Required Start HEAD (original A0):** `30544be93576912f8be8eedd411c2e77ce9eb7cb`  
**FU1 correction Start HEAD:** `a1f250865e8c12e517a069010b544b1e334c8d02`  
**Nature:** Independent problem audit, lifecycle map, spec framing, and test design.  
**Code changes in this round:** audit document only (no production / test / prompt / catalog / SSOT edits).

**FU1 note:** Independent review corrected an over-absolute B1 claim about DIR `current_state` after goal change, and required B2 to state the conditional stale-answer authorization risk via `activeTargets()`. Topic / multi-tag / Primary / sticky Blueprint / inert `topic_reassessment_required` conclusions are unchanged.

---

## 0. Executive verdict

H4 should solve two related problems without collapsing them into one:

1. **Topic Semantic Recognition** — today is **regex-only** at Blueprint build (`classifyDecisionTopic`, classifier `deterministic_m23_v1`). Primary Q&A does **not** emit structured topic codes. Catalog legality gating already exists and must stay.
2. **Blueprint Rebuild** — **confirmed `goal_change` → `applyConfirmedGoalChange`** already rebuilds scope correctly under user confirmation. Ordinary DC updates do **not** rebuild. Mid-session topic reassessment (`topic_reassessment_required`) is **parsed but inert**.

**Critical product distinction (already partially encoded):**  
**Topic change ≠ decision-goal change.** Background/constraint/option supplements must not auto-rebuild Blueprint. True goal change must keep `goal_change → confirm → applyConfirmedGoalChange`.

H3-R2-FU1 / H2-R6 / Layer soft-open / Candidate Completeness are **out of scope to modify** in H4 implementation; H4 must inherit them.

---

## 1. Current Topic Recognition — complete analysis

### 1.1 Authority surface

| Symbol | File | Role |
| --- | --- | --- |
| `classifyDecisionTopic` | `lib/poju/decision-intake/topic-classify.ts:80-189` | Sole production topic classifier |
| `filterCatalogLegalIds` | `topic-classify.ts:192-210` | Catalog fail-closed filter for proposed DIR/DDR ids (**no production caller passes model proposals today**) |
| Topic Applicability SSOT | `lib/poju/decision-context/catalog/topic-applicability.v1.ts` | Maps `topic_code → target_dir_id` |
| `buildCatalogBlueprintScope` | `blueprint.ts` (~235+) | Applies topic → DDR-07 / topic DIR seed |
| `ensureDecisionBlueprint` | `blueprint.ts:480+` | Calls classify on create / recompute / `goal_target` |

### 1.2 Algorithm (confirmed)

1. Concatenate `decision_question` + `extra_text`; empty → `other`, `page_07_emit=false`, `used_uncertain_fallback=true` (`topic-classify.ts:90-100`).
2. Run independent regex rules for `career | entrepreneurship | relationship | relocation | education | timing` (`34-59`, `103-105`).
3. Domain tags retain all matches in `topic_tags`, but **seed only one primary pack** via `PRIMARY_ORDER`: entrepreneurship → relationship → relocation → education → career (`115-128`). Multi-match recorded in `notes`.
4. Load Topic Applicability catalog; map primary tag → `topic_dir_ids`; illegal ids rejected (`133-175`).
5. `page_07_emit = legalDirs.length > 0`; `confidence: "high"` only when domain + catalog + ≥1 legal dir (`180-188`).
6. No domain → `timing` or `strategic_choice`, core-only (`136-149`).

### 1.3 What regex can / cannot do (evidence-backed)

| Capability | Status | Evidence |
| --- | --- | --- |
| Explicit ZH/EN keyword career / startup / relationship / move / education | Works for listed stems | Rules `34-59`; tests `scripts/test-m2-3-decision-blueprint.ts` |
| Fail-closed when unclear | Works | Uncertain → `strategic_choice`, `page_07_emit=false` (`136-149`; test ~262-267) |
| Catalog-gated topic DIR | Works | `topicDirsFromRules` + illegal reject |
| Synonym / paraphrase without listed stems | **Weak / fails** | No semantic layer; e.g. colloquial “去外地工作” may miss relocation (no `外地` in regex) — **SPECULATIVE edge**, pattern gap is confirmed by rule list `49` |
| Distinguish mention vs primary decision topic | **Weak** | Any substring hit (e.g. `老板`, `job`) can fire domain (`37`) |
| Multi-topic primary + secondary | **Partial** | All tags kept in `topic_tags`; **only one pack seeded** (`115-128`). Catalog docs allow multi-tag **union** (`topic-applicability.v1.ts:12-13`) — **policy mismatch confirmed** |
| Confidence as semantic certainty | **Misnamed** | `high` = keyword+catalog match, not model certainty (`184-185`) |
| Mid-session topic correction without goal_change | **Missing** | Sticky blueprint early-return (`blueprint.ts:521-558`) |

### 1.4 Primary single-call interaction (confirmed)

- Production collecting uses **one** Primary Q&A call (`adaptive-turn.ts` comments ~2646; `generatePrimaryQaTurn`).
- USER payload already includes frozen `decision_blueprint` (incl. `topic_tags`, `page_07_emit`) and Need `code_applicability_active` (`understanding-user-context-projector` / `report-need-primary-contract.ts:152-167`).
- Primary **output** has **no** `topic_code` / `topic_tags` / `proposed_topic_dir_ids` fields (`primary-qa-model.ts` — grep shows no `topic_` output fields).
- `investigation_path.topic_reassessment_required` is in schema/prompt (`primary-qa-developer-prompt.ts:86,164`; parsed `report-need-primary-contract.ts:486,829`) but **never consumed** to recompute Blueprint (only defaults/false stubs in `adaptive-turn.ts:1285,1582,2105`).

**Reuse verdict (analysis only):** Extending the **existing** Primary JSON with structured topic **hypothesis** fields can carry semantics **without a second LLM call**. Applying those hypotheses to Blueprint must remain **code-authorized** (Catalog legality + explicit recompute policy). Do **not** treat model topic suggestion as authority.

---

## 2. Blueprint init & rebuild lifecycle

### 2.A New session: question → Topic → Catalog → Blueprint → DC

| Aspect | Current |
| --- | --- |
| Entry | `bootstrapFreshSessionMainLoop` → `ensureDecisionBlueprint({ recompute_scope: true })` (`fresh-session-bootstrap.ts`) |
| State source | Opening statement → `definition.decision_question` + dilemma extras |
| Auth | Opening is not an answer to a prior ask; `init_only` skips answer→DC write |
| Behavior | Full catalog scope; topic pack + DDR-07 when `page_07_emit`; P0+topic DIRs seeded `unknown` |
| Correct | Fail-closed uncertain topic; Catalog-bound dirs; versioned Blueprint |
| Gap | Regex semantics only; multi-tag seed vs catalog union mismatch |

### 2.B Ordinary Q&A: DC update — topic re-eval?

| Aspect | Current |
| --- | --- |
| Entry | `runAdaptiveQuestionTurn` → `ensureDecisionBlueprint({ now })` **without** `recompute_scope` (`adaptive-turn.ts:2425` etc.) |
| Behavior | If blueprint exists, same context/session, no missing DC dirs → **early return existing blueprint** (`blueprint.ts:521-558`); only priority-band activation |
| Topic | **Not reclassified** on ordinary turns |
| Correct | Background facts / constraints update DC without rebuilding investigation scope |
| Gap | Legitimate mid-session topic clarification (without goal rewrite) cannot update `page_07_emit` / topic DIRs |

### 2.C Goal change: detect → confirm → rebuild

| Aspect | Current |
| --- | --- |
| Detect | Primary `classification: "goal_change"` + grounded `proposed_decision_target` (`answer-interpretation.ts` / Primary prompt) |
| Auth | **No DC write** on detection; queues `pending_intake_control` (`answer-interpretation.ts` ~943+) |
| Confirm | `parseGoalChangeConfirmation` — **no Primary** on confirm/decline (`pending-intake-control.ts`) |
| Apply | `applyConfirmedGoalChange` only (`goal-change-blueprint-update.ts:73+`) |
| Rebuild | `ensureDecisionBlueprint({ goal_target })` — **target text only**, no opening leak (`blueprint.ts:512-513`, `goal-change:102-112`); `blueprint_version = old+1` |
| Correct | User confirmation required; draft-only; C1 idempotency; history + change log; out-of-scope DIRs deprecated (not deleted); old-target facts → `not_applicable` with prior state; constraints/conflicts retained; `adaptive_ask_plan` / `next_question_plan` cleared; review_cycle bump; **DIR states reaggregated** after fact updates (see B1) |
| Open / conditional risks | B1 policy gap (when reaggregated target-dependent DIRs must stay `unknown`); B2 conditional stale `last_sent_question` authorization — see §3 |

Ordinary `definition_patch` is **not persistable** and does **not** rebuild Blueprint (`answer-interpretation.ts` ~1128+) — correct separation from goal_change.

#### Goal-change DIR state pipeline (B1 — confirmed call chain)

After lifecycle edits and fact supersession, `applyConfirmedGoalChange` calls:

1. `reaggregateDirsOnSession(rebuilt.session, dirs, { realityFacts, constraints, conflicts, nowIso })`  
   (`goal-change-blueprint-update.ts:202-207`)
2. → `reaggregateDirsIntake(...)` (`na-validation-from-session.ts:404-411`)
3. → per non-deprecated DIR: `aggregateDirStateIntake(...)` (`dir-aggregator-intake.ts:166-190`)

`aggregateDirStateIntake` **recomputes** `current_state` from current RealityFacts / Constraints / Conflicts / N/A validation (`dir-aggregator-intake.ts:73-163`). It does **not** copy the pre-goal-change `current_state` verbatim. Outcomes may be `conflict`, `n_a`, `known`, or `unknown` depending on remaining evidence.

Separately, `reopened_dir_ids` (target-dependent DIRs still in new scope) drive **depth reset** in Understanding budget (`goal-change:140-142`, `255-258`). There is **no** unconditional `current_state = "unknown"` write for those DIRs.

#### Post-rebuild answer authorization (B2 — confirmed + conditional)

- Apply clears `adaptive_ask_plan` and `next_question_plan`, but **does not** assign `last_sent_question = null` (`goal-change:259-289`).
- `buildUnderstandingState` copies prior `session.decision_understanding.last_sent_question` (`understanding-state.ts:734-735`).
- `activeTargets()` authorizes ordinary answers **only** from `last_sent_question` (DIR/DDR/role codes); Blueprint version is **not** checked (`answer-interpretation.ts:397-448`).
- Happy path: `continueOrdinaryAfterIntakeControl` → `planFromState` → attach new question replaces `last_sent` (FU8-C4 asserts new ordinary plan after confirm — `test-m1-production-adaptive-question-loop.ts` ~6754-6818).
- Conditional risk: if no new question is successfully generated **and sent**, the old `last_sent_question` can remain the sole answer-authorization target for a post-rebuild user turn.

### 2.D After rebuild: Need / Path / planning sync

| Aspect | Current |
| --- | --- |
| Entry | `continueOrdinaryAfterIntakeControl` → `buildUnderstandingState` → `planFromState` (`adaptive-turn.ts` ~4891+) |
| Derived Path/Need | Dropped when `blueprint_version` / `context_version` mismatch (`carryForwardDerivedJudgments`, `report-need-primary-contract.ts:521-581`) |
| DIR state | Recalculated via production reaggregation (B1 chain above); depth cleared for reopened/added/reactivated DIRs |
| Correct | New Understanding + new plan after confirm (happy path); H2 Path equality still applies on subsequent asks |
| Conditional risk (B2) | `last_sent_question` not explicitly cleared; stale authorization possible if new ask is not sent — clearing `next_question_plan` alone does **not** invalidate answer targets |

---

## 3. Confirmed problems & evidence

| ID | Problem | Evidence | Not speculative? |
| --- | --- | --- | --- |
| T1 | Topic semantics are regex-only; Primary does not emit topic codes | `topic-classify.ts:28` classifier; `primary-qa-model.ts` no topic outputs | Yes |
| T2 | Multi-tag: Catalog allows pack **union**; classifier seeds **one** primary pack | `topic-applicability.v1.ts:12-13` vs `topic-classify.ts:115-128` | Yes |
| T3 | Broad keywords can false-trigger domain (e.g. `老板`, `job`) | Rule `career` regex `topic-classify.ts:37` | Yes (mechanism); case severity varies |
| T4 | Mid-session Blueprint sticky: no reclassify without `recompute_scope` / `goal_target` | `blueprint.ts:521-558` | Yes |
| T5 | `topic_reassessment_required` dead letter | Parsed `report-need-primary-contract.ts:486`; no apply consumer; stubs `adaptive-turn.ts:1285+` | Yes |
| T6 | `proposed_dir_ids` / `proposed_ddr_ids` on `ensureDecisionBlueprint` unused by production callers | Options `blueprint.ts:486-487`; callers only bootstrap / ordinary / goal_target | Yes |
| B1 | See refined B1 below — **not** “current_state never reset” | Reaggregation chain + reopen bookkeeping | Confirmed **behavior**; open **policy/test** gap |
| B2 | Confirmed invalidation omission with **conditional** stale-authorization risk | Apply omits clear; `activeTargets` keyed only to `last_sent` | Yes (omission + conditional risk) |
| B3 | Dual Page07 gates (intake `page_07_emit` vs delivery helpers) | `decision-report-pages.ts:73-87` parallel path | Yes (architecture drift); H4 may defer delivery alignment |

#### B1 (refined) — DIR reopen / reaggregation

**Confirmed behavior (code):**

- Target-dependent DIRs in new scope are listed in `reopened_dir_ids` (`goal-change-blueprint-update.ts:34-40`, `140-142`).
- Those IDs (plus added/reactivated) have `depth_by_dir` entries deleted (`255-258`).
- Target-only / out-of-scope-related facts may be marked `not_applicable` with prior state logged (`144-166`).
- Constraints and conflicts are passed into reaggregation unchanged (`202-206`).
- DIR `current_state` is then **recomputed** by `reaggregateDirsOnSession` → `reaggregateDirsIntake` → `aggregateDirStateIntake` from the updated evidence set (`goal-change:202-207`; `na-validation-from-session.ts:385-411`; `dir-aggregator-intake.ts:73-190`).
- Therefore `current_state` is **not** simply left as the pre-change value, and the code also does **not** guarantee every target-dependent DIR becomes `unknown`.

**Open policy / test gap (not a proven “missing write” bug):**

- No explicit invariant states whether target-dependent DIRs **must** remain `unknown` after goal change when retained shared facts or constraints still satisfy roles.
- Product + H4-R2 tests must define: which old evidence may still support target-dependent DIRs, and whether forced re-confirmation is required.

#### B2 (refined) — `last_sent_question` authorization

**Confirmed invalidation omission with conditional stale-authorization risk:**

1. Apply clears `next_question_plan` and `adaptive_ask_plan`, but does not clear `last_sent_question`.
2. Understanding builder copies existing `last_sent_question`.
3. `activeTargets()` uses that object as the sole ordinary answer-authorization source (no Blueprint-version gate).
4. Success path usually generates and sends a new question (FU8-C4 covers new plan after confirm).
5. If the new plan cannot be generated or attached/sent, the old `last_sent` may still authorize answers under the new goal.

H4-R2 implements any fix; A0/FU1 only documents the risk and required tests.

**Not claimed as defects without evidence:** “Primary must replace all regex”; “every multi-topic session must seed all packs”; delivery Page07 must equal intake in H4-R1; “DIR current_state is never recalculated after goal change.”

---

## 4. Scenario matrix

| Scenario | Example input | Expected H4 direction | Current behavior | Gap |
| --- | --- | --- | --- | --- |
| Explicit career | “要不要离职跳槽拿这个 offer？” | Primary topic `career`; Catalog `DIR-JOB-OFFER`; `page_07_emit` | Regex hits career; pack seeded; tests pass | OK for keyword-clear cases |
| Explicit entrepreneurship | “要不要创业做这个生意？” | `entrepreneurship` / `DIR-BIZ-MODEL`, not generic career | Regex entrepreneurship; PRIMARY_ORDER prefers entrepreneurship over career | OK when stems present |
| Explicit relationship | “要不要分手/结婚？” (`Q_REL` style) | `relationship` / `DIR-REL-DYNAMICS` | Confirmed in `test-m2-3-decision-blueprint.ts` | OK |
| Work + relocation | “工作要不要换，顺便要不要搬去另一个城市？” | Identify **primary + secondary**; seed policy TBD (union vs primary) | Both tags in `topic_tags`; **one** pack by PRIMARY_ORDER (relocation before career) | Secondary pack may be dropped (T2) |
| Keyword-only mention | “跟老板吃饭时聊到周末安排” | Should **not** open career topic pack | `老板` alone can match career (`37`) | False trigger risk (T3) |
| Reality constraint supplement | “预算最多还能撑六个月” | DC fact/constraint only; **no** Blueprint rebuild | Ordinary path; sticky blueprint | Correct |
| Correct a reality fact | “之前说错了，其实没有签竞业” | `correction` → DC; not goal_change | Correction classification path; not Blueprint rebuild | Correct |
| True goal change | “其实我要决定的不是要不要离职，而是要不要出国读研” | `goal_change` → confirm → rebuild | Implemented M2.4 path | Correct skeleton; H4-R2: B1 policy tests + B2 send/fail paths |
| Confirm new goal | User confirms proposed target | Rebuild from target-only; deprecate out-of-scope; clear plans; reaggregate DIRs; send new ask | `applyConfirmedGoalChange` + continue/plan | Happy path OK (FU8-C4); B1 policy + B2 failure path under-specified |
| Overlapping old/new topics | Career → career+relocation goal | Retain in-scope facts; deprecate out-of-scope DIRs; supersede target-only facts; **reaggregate** DIR state from remaining evidence | Facts/constraints retained; DIR state recalculated (not forced unknown) | Policy gap: which shared evidence may keep target-dependent DIRs non-unknown (B1) |
| Non-overlapping topics | Relationship → pure education goal | Old topic DIR deprecated; new pack seeded; Path/Need re-sync; new ask replaces last_sent | Deprecate + version gate drops derived Path; last_sent cleared only if new ask attaches | Conditional stale last_sent if no new send (B2) |
| Unclear topic | “我该怎么办比较好？” | Core Catalog only; `page_07_emit=false` | `strategic_choice` fallback | Correct fail-closed |

---

## 5. H4 goals vs non-goals

### Goals

1. Raise topic recognition beyond bare keyword matching **without** a second LLM call — prefer Primary joint-schema extension + deterministic Catalog apply.
2. Define when topic reassessment may **propose** scope change vs when only Understanding notes update.
3. Keep decision-goal change on the existing confirm → `applyConfirmedGoalChange` path; in H4-R2 clarify target-dependent DIR evidence policy after reaggregation and close conditional stale `last_sent` authorization.
4. Preserve H2 Path/Need authorization, H3 Layer soft-open, H3-R2 L1/L2/L3 + FU1 fallback auth.

### Non-goals

- Replacing Need SSOT / Fact SSOT / Readiness / Freeze / Delivery.
- Auto-rebuilding Blueprint on every topic hint or every user detail.
- Letting the model directly write RealityFacts, freeze, or authorize formal asks.
- Expanding Topic/DIR/DDR Catalog contents in R1 unless audit proves a specific missing rule id (prefer reuse existing SSOT).
- Browser/Luna E2E in A0/R1 unless separately authorized.

---

## 6. Minimal production code touch list (for later R1/R2 — not this round)

### H4-R1 (Topic Semantic Recognition) — candidate files

- `lib/poju/decision-intake/topic-classify.ts` (retain deterministic core; accept validated hints)
- `lib/poju/decision-intake/blueprint.ts` (recompute policy hooks; still Catalog-bound)
- `lib/poju/decision-intake/primary-qa-model.ts`
- `lib/poju/decision-intake/primary-qa-developer-prompt.ts`
- `lib/poju/decision-intake/understanding-context-payload.ts` / user projector (if USER topic block needed)
- `lib/poju/decision-intake/report-need-primary-contract.ts` (consume or redefine `topic_reassessment_required`)
- `lib/poju/decision-intake/types.ts`
- `lib/poju/decision-intake/adaptive-turn.ts` (wire reassessment **proposal** only; no silent rebuild)

### H4-R2 (Blueprint Rebuild hardening)

- `lib/poju/decision-intake/goal-change-blueprint-update.ts` (explicit last_sent / Path invalidation if product requires; any forced target-dependent DIR policy **after** reaggregation — do not remove reaggregation)
- `lib/poju/decision-context/dir-aggregator-intake.ts` / `na-validation-from-session.ts` only if policy needs shared helper changes
- `lib/poju/decision-intake/understanding-state.ts`
- `lib/poju/decision-intake/answer-interpretation.ts` (`activeTargets` version/scope guard if chosen)
- `lib/poju/decision-intake/invalidate-unauthorized-ask-plan.ts` (if needed for stale plan)
- `lib/poju/decision-intake/adaptive-turn.ts` (post-rebuild continue / fail-closed when no new ask)
- Possibly `fresh-session-bootstrap.ts` if init policy changes

**Do not touch for H4:** `REPORT_INFORMATION_NEEDS` content, scoring/sort keys, Readiness/computeMustAsk semantics, H3 candidate completeness helpers, `public/sw.js`, DB.

---

## 7. Primary single-call reuse

| Question | Answer |
| --- | --- |
| Can Primary carry topic semantics without a new LLM? | **Yes, in principle** — extend joint JSON with hypothesis fields (e.g. primary/secondary topic codes, reassessment reason, confidence), validated against Catalog closed set |
| Can Primary alone authorize Blueprint rebuild? | **No** — model suggestion ≠ code authority; must pass Catalog legality + explicit recompute/confirm rules |
| Should R1 add a second model call? | **No** (H4-A0 constraint and Non-Negotiable for this stage) |
| What about regex? | **Retain as fail-closed baseline / bootstrap**; do not assume total removal until R1 proves Primary+Catalog parity |

---

## 8. New data structures?

| Need | Prefer |
| --- | --- |
| Topic hypothesis from Primary | Fields on existing Primary output / Investigation Path — **not** a new DB |
| Formal topic scope | Existing Blueprint `topic_tags` / `page_07_emit` + Topic Applicability SSOT |
| Goal change audit | Existing `blueprint_change_log` / `BlueprintChangeRecord` |
| Facts | Existing RealityFacts only |

**No new Fact DB / Need DB.** If multi-pack seeding is adopted, it should still be Catalog rule–driven (`multi_tag_ok`), not a parallel store.

---

## 9. Test plan & regression shield

### New (to design in R1/R2 — not written in A0)

1. Topic hypothesis parse + Catalog reject illegal codes.
2. Keyword false-trigger cases that Primary/context should not elevate to `page_07_emit`.
3. Multi-topic primary/secondary policy (once product chooses union vs primary).
4. `topic_reassessment_required` → proposal only vs confirm/rebuild matrix.
5. Goal change / reaggregation (B1): after confirm, assert DIR `current_state` matches `aggregateDirStateIntake` on post-supersession facts/constraints; cover cases where shared retained evidence leaves a target-dependent DIR non-`unknown`; cover depth reset for `reopened_dir_ids`. Do **not** assert “always unknown” unless product locks that invariant.
6. Goal change / last_sent (B2):
   - Success: new question generated **and sent** → old `last_sent` replaced.
   - Failure: new plan not sendable → old `last_sent` must **not** authorize answers under the new goal (`activeTargets` / answer path).
   - Do **not** treat `next_question_plan === null` alone as proof that answer authorization is invalidated.
7. Overlap vs non-overlap topic transition fixtures.

### Regression must stay green

| Suite | Why |
| --- | --- |
| H2 contract (33) + H2-R6 (6) | Path/Need auth, Session Path equality |
| H3-R1-FU4 (13) | Layer soft-open; E2c late_hits |
| H3-R2 completeness + FU1 (15) | L1/L2/L3, INPUT 8, cq_fallback_* auth |
| G Primary reply decouple (11) | Natural vs ask |
| Primary QA single-call | Still one invoke |
| `test-m2-3-decision-blueprint.ts` | Catalog init / sticky / topic packs |
| `test-m1-production-adaptive-question-loop.ts` (goal_change FU8) | Confirm/decline/replay |
| `test-di21-b-adaptive-turn-integration.ts` | No mutate before confirm |

Browser / Luna E2E: **NOT RUN** in A0; reserve for H4-FU.

---

## 10. Suggested H4-R1 → R2 order

1. **H4-R1 — Topic Semantic Recognition**
   - Spec: Primary hypothesis schema + Catalog validation + when reassessment may run.
   - Keep regex as bootstrap/fallback.
   - Wire `topic_reassessment_required` to a **controlled** proposal path (Understanding / optional pending control) — **not** silent Blueprint rewrite.
   - Decide multi-tag seed policy explicitly (align classifier with Catalog `multi_tag_ok` or document single-primary as intentional).
2. **H4-R2 — Blueprint Rebuild**
   - Only after R1 policy is clear.
   - Lock B1 product invariant (forced unknown vs evidence-driven reaggregation) and add tests.
   - Close B2 conditional stale-authorization path (explicit clear and/or `activeTargets` fail-closed when Blueprint/DC versions advance without a new send).
   - If product allows topic-pack expansion without full goal rewrite, define a **separate** confirmable control kind — do not overload `goal_change`.
3. **H4-FU** — cross-suite regression + optional Browser/Luna.

---

## 11. Risks, open questions, decisions needed

| Item | Notes |
| --- | --- |
| Multi-tag seed policy | Catalog says union; classifier seeds one. **Product decision required before R1 coding.** |
| Threshold for mid-session topic reassessment | Avoid thrashing on every detail; prefer high-bar + confirm for scope expansion (`no_silent_scope_expansion` already documented on Catalog rules). |
| Whether Primary hypothesis may demote `page_07_emit` | Fail-closed demotion vs sticky pack — decide in R1 spec. |
| Delivery Page07 vs intake `page_07_emit` | Drift exists; likely **out of H4-R1** unless it blocks Need gates. |
| Target-dependent DIR evidence after goal change (B1) | Reaggregation already runs. Decide whether shared retained Facts/Constraints may leave these DIRs non-`unknown`, or whether forced re-ask/`unknown` is required. |
| Stale last_sent after goal change (B2) | Confirmed omission + conditional risk via `activeTargets`. R2 must test success send vs no-send; prefer explicit clear and/or version-gated fail-closed. |

---

## 12. Inheritance checklist (must not regress)

1. `REPORT_INFORMATION_NEEDS` sole Need SSOT  
2. RealityFacts sole reality authority  
3. No second Fact/Need store  
4. Model topic ≠ code authorization  
5. DIR/DDR via Catalog legality only  
6. Blueprint = formal investigation scope authority  
7. H2 Need eligibility / Path / Readiness  
8. `can_ask` ≠ `must_ask`  
9. H3-R1 Layer soft-open  
10. H3-R2 L1/L2/L3 + INPUT 8 + budget restrict  
11. H3-R2-FU1 `cq_fallback_*` current-state auth  
12. Returned Path ≡ Session Path identities/versions  
13. No model freeze/delivery  
14. **No additional LLM call** for topic recognition  

---

## 13. A0 delivery meta

| Item | Value |
| --- | --- |
| Original A0 Start HEAD | `30544be93576912f8be8eedd411c2e77ce9eb7cb` |
| FU1 correction Start HEAD | `a1f250865e8c12e517a069010b544b1e334c8d02` |
| Production code changed | **No** |
| Test code changed | **No** |
| Prompt / Catalog / Need SSOT changed | **No** |
| This document | `docs/eastern-os/decision-intake-2.1/DI21-H-H4-A0-AUDIT.md` |
| Next | Independent review of FU1 B1/B2 corrections → then close A0 / authorize H4-R1 only if approved |

**Stop. Do not start H4-R1 in this round.**
