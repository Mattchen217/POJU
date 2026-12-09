# DI21-H H3-R1-FU1 Implementation Notes

**Stage:** H3-R1-FU1 — Production-path Test Strengthening. **Stop after FU1. Do not start H3-R2 / H4.**

## Start HEAD

`3d5e6b4d3694da94e44f1828869a3cfc5e3522d5`

## What changed

**Test-only.** No production logic changes (`adaptive-turn.ts` / gates / SSOT / prompts / models untouched).

`scripts/test-di21-h-h3-r1-layer-soft-open.ts` rewritten for strict behavioral proofs:

| Item | Change |
| --- | --- |
| A3 | Primary USER `current_intake_layer` must be `problem_understanding`; pick must be `desired_outcome`; layers differ; final authorize + Path/Session equality |
| A4 | Symmetric: `desired_outcome` → `report_details` |
| B2 | Real `final_understanding_review` fixture (`can_ask=false`, legal candidates present); production `runAdaptiveQuestionTurn` refuses formal ask |
| C | Open conflict DC → dedicated clarification wording / `collection_mode=clarification` survives empty-prefs Gate path |
| D1–D3 | P0/P1/P2 catalog SSOT+Blueprint; Primary≠fallback; early layer no false delivery |
| E1/E2 | ≥9 **real** `buildIntakeCandidatesFromDc` IDs; INPUT 8; omit-inject; first-slot; late-ranked residual logged |

### Residual (not fixed in FU1)

When current plan is **present but late** in `ranked_candidate_ids` (beyond first 8), R1 prepend does **not** re-prioritize — plan can be truncated (`late_hits=0`). Omit-from-ranked inject still works. Left for a later FU / H3-R2 decision; production not modified per FU1 rules.

## SHAs

| Item | SHA |
| --- | --- |
| Start HEAD | `3d5e6b4d3694da94e44f1828869a3cfc5e3522d5` |
| Implementation | _none — test-only_ |
| Test | `f81033d25ba0f2c0e53ae4c586a1a8a44bfe66a0` |
| Docs / Final Tip | `9458ea6b4b9a22e5105ba71160496c96a68c7d17` |
