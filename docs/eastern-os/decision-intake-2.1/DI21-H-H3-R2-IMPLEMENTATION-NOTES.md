# DI21-H H3-R2 Implementation Notes

**Stage:** H3-R2 — Candidate Completeness / INPUT 8 Backfill.  
**Stop after independent review. Do not start H4.**

## Start HEAD

`f0c67f96a4493a92da78900255837e9a51a7d65c`

## What changed

### Shared L2 helper

`lib/poju/decision-intake/plannable-intake-candidates.ts`

- `preparePlannableIntakeCandidates({ dc, blueprint, budget })` — single copy of former `planFromState` eligibility (depth, answered, Blueprint, purpose, DDR, sufficiencyBlocking / budget-restricted plannable).
- Catalog fallback canonical build + `validateCatalogFallbackPlanForInput` for INPUT plan checks (no new question generation).

### Production wiring

`lib/poju/decision-intake/adaptive-turn.ts`

- `planFromState` consumes shared L2 helper then ranks (scoring unchanged).
- `tryCatalogFallbackForOpenBlocking` uses shared fallback canonical builder.
- `buildLegalCandidatesForUnderstanding`:
  1. Build current L2 from **current** Understanding budget.
  2. Ordinary plan → slot 0 **only if** in current L2 (canonical L2 mappings).
  3. `cq_fallback_*` → slot 0 only via dedicated current-state validation.
  4. Walk ranked; skip invalid / non-L2 / duplicates; preserve order.
  5. Backfill empty slots from L2 source order (no re-score; no must_continue jump).
  6. Hard cap 8.
  7. No-DC/BP single-plan escape preserved.

### Tests

`scripts/test-di21-h-h3-r2-candidate-completeness.ts` — L2 parity, backfill, stale ordinary plan, fallback, budget/depth lifecycle, no-DC escape.

## Explicitly unchanged

Scoring · Readiness · computeMustAsk · REPORT_INFORMATION_NEEDS · Layer soft-open · Primary×1 · Provider/routing · H4 topic/Blueprint rebuild · `public/sw.js` · DB
