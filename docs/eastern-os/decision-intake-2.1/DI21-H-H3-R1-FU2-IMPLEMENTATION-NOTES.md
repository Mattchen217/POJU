# DI21-H H3-R1-FU2 Implementation Notes

**Stage:** H3-R1-FU2 — Current Plan Retention & Early-Layer No-Candidate Proof.  
**Stop after FU2 independent review. Do not start H3-R2 / H4.**

## Start HEAD

`ffd515d466a9031069649b9d56bc43fc0140d916`

## What changed

### Production (minimal)

`lib/poju/decision-intake/adaptive-turn.ts` → `buildLegalCandidatesForUnderstanding()`:

- Current plan ID is always moved to INPUT-8 slot 0 (deduped), whether absent from ranked or already late in ranked.
- Implementation: `[planId, ...rankedIds.filter(id => id !== planId)]` (falls back to candidate list order when ranked empty).
- Does **not** change legality / Need mapping / report-purpose checks / Primary USER protocol / INPUT 8 cap.

### Tests

`scripts/test-di21-h-h3-r1-layer-soft-open.ts`:

| Item | Change |
| --- | --- |
| E2a | ranked omits plan → plan first, once, ≤8, relative order preserved |
| E2b | ranked first is plan → plan first, once |
| E2c | plan at ranked index ≥8 → **late_hits === 1**, plan is `legal_candidates[0]` |
| D3 | Real ordinary-path fixture: all Blueprint DIRs on DC with empty roles → zero selectable candidates; blocking `DIR-DEF-QUESTION` Need retained; Primary USER `legal=0` + `problem_understanding`; final `verdict=continue`, not `ready_for_final_confirm` / `ready_for_delivery`; `planner_blocked` + `intake_layer_no_selectable_candidate` |

Preserved FU1 proofs: A3/A4/B2/C/D1/D2/E1.

### Not changed

REPORT_INFORMATION_NEEDS · Blueprint · Intake Layer Gate · Readiness formulas · Primary prompt · PFA · model routing · Provider · tokens/timeouts · DB · `public/sw.js` · earlyIntakeLayer / protectOpenBlocking / Catalog fallback semantics.

## Evidence snapshots

- E2: `real=19 omit_out=8 first_out=8 late_out=8 late_hits=1 plan0=cq_dir_DIR-EDU-PATH`
- D3: `layer=problem_understanding primary_legal=0 blocking=1 verdict=continue outcome=planner_blocked`
