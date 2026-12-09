# DI21-H H3-R2 Implementation Notes

**Stage:** H3-R2-FU1 — Catalog Fallback Authorization Closure & Lifecycle Proof.  
**Stop after independent review. Do not start H4.**

## Start HEAD (FU1)

`6fc53f58cc10c3d4645cd9d48add8952ebbb8627`

## What changed (H3-R2 + FU1)

### Shared L2 helper

`lib/poju/decision-intake/plannable-intake-candidates.ts`

- `preparePlannableIntakeCandidates({ dc, blueprint, budget })` — single copy of former `planFromState` eligibility (depth, answered, Blueprint, purpose, DDR, sufficiencyBlocking / budget-restricted plannable).
- Catalog fallback canonical build shared by:
  - `tryCatalogFallbackForOpenBlocking`
  - `validateCatalogFallbackPlanForInput`
  - formal authorization rebuild (`authorizeCatalogFallbackAskFromCurrentState`)
- FU1: `validateCatalogFallbackPlanForInput` takes live `blocking_needs` and derives gate / may-affect / gap from the current must_continue Need — never from the stored plan’s own authority fields. Explicit equality on id / DIR / DDR / Need / roles / gate / critical / depth / budget_cost.
- FU1: `authorizeCatalogFallbackAskFromCurrentState` validates → canonical RankedPlanningCandidate → `buildAdaptiveQuestionPlan` (no `planNextAskFromCandidates`).

### Production wiring

`lib/poju/decision-intake/adaptive-turn.ts`

- `planFromState` consumes shared L2 helper then ranks (scoring unchanged).
- `tryCatalogFallbackForOpenBlocking` uses shared fallback canonical builder + ranked helper.
- `buildLegalCandidatesForUnderstanding`:
  1. Build current L2 from **current** Understanding budget.
  2. Ordinary plan → slot 0 **only if** in current L2 (canonical L2 mappings).
  3. `cq_fallback_*` → slot 0 only via dedicated current-state validation (Need-authoritative).
  4. Walk ranked; skip invalid / non-L2 / duplicates; preserve order.
  5. Backfill empty slots from L2 source order (no re-score; no must_continue jump).
  6. Hard cap 8.
  7. No-DC/BP single-plan escape preserved.
- FU1: `rebuildAuthorizedCandidate`:
  - Ordinary `cq_dir_*` path unchanged (ranked-set membership).
  - `cq_fallback_*` uses dedicated current-state authorize helper (never ordinary ranked lookup → no `candidate_not_in_ranked_set` false reject).
  - Mandatory Code Gate rebuilds Catalog fallback through the same path (not only inject).
  - Preserves code-owned fallback wording; Primary model wording rules unchanged.
  - Stale / invalid fallback fails closed.

### Tests

`scripts/test-di21-h-h3-r2-candidate-completeness.ts` — L2 parity, backfill, stale ordinary plan, fallback INPUT, **Primary-selected + Code Gate fallback authorization**, stale rejection matrix, **real depth-cap lifecycle**, **budget-restricted L2**, no-DC escape.

## Explicitly unchanged

Scoring · Readiness · computeMustAsk · REPORT_INFORMATION_NEEDS · Layer soft-open · Primary×1 · Provider/routing · H4 topic/Blueprint rebuild · `public/sw.js` · DB
