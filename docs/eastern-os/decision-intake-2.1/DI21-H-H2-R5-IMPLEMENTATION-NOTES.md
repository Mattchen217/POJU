# DI21-H H2-R5 Implementation Notes

**Stage:** H2-R5 — Exercise Actual Final Validators in Production-Path Tests. **Stop after H2-R5. Do not enter H3/H4.**

## Start HEAD

`439919fedb7a84605919ccf006bcef3150089c09`

## What changed

### Inject at validator boundaries (not early askAuthFailed)

`formalAskFinalValidationInject` remains test-only. Behavior changed so production ranked lookup / plan builder actually run:

- `force_not_in_ranked_set` — after real `planNextAskFromCandidates()`, filter the selected candidate out of `ranked.ranked`, then production `find()` returns null → `candidate_not_in_ranked_set`.
- `force_scope_budget_reject` / `force_code_gate_final_reject` — after Need auth + ranked hit, call real `buildAdaptiveQuestionPlan()` with `__test_force_validation_reject` so the real `validateScopeDepthBudget` runs first, then test forces `validation.ok === false` with a deterministic `reason_code`. Production `if (!built.validation.ok)` clears Path.
- Gate reject reuses the same rebuild path (`rebuildAuthorizedCandidate`) after Gate Need authorization.
- `__observe` (test-only) records `need_authorized`, `ranked_ran`, `ranked_hit_before_filter`, `ranked_hit`, `plan_builder_ran`, `plan_validation_ok`, `plan_validation_reason`.

### question-generation test hook

`buildAdaptiveQuestionPlan` accepts optional `__test_force_validation_reject`. When unset, production validation is unchanged. When set, applied **after** `validateScopeDepthBudget` returns.

### Deterministic A–F

`scripts/test-di21-h-h2-r3-final-ask-path.ts` asserts real validator execution via `__observe`. D asserts `Path.selected_need_id ∈ Primary USER legal_candidates[plan.candidate_id].need_ids`.

### Unchanged (hard)

- `decideOrdinaryFormalAskAuthorization`
- `resolveFormalAskCandidateNeed`
- `buildAskAuthorizationRejectedResult` / `clearInvestigationPathSelectedPair`
- conflict / pending / intake-control dedicated paths
- REPORT_INFORMATION_NEEDS SSOT, DC RealityFacts, PFA sidecar
- Primary one LLM; PFA parallel; no third LLM
- models / provider / routing / timeout / token / fallback
- no DB migration; `public/sw.js` unmodified
- INPUT 8 / OUTPUT 8 / intake-layer hard filters unchanged

## SHAs

| Item | SHA |
| --- | --- |
| Start HEAD | `439919fedb7a84605919ccf006bcef3150089c09` |
| Implementation | `e746869284a718ffe8f0b9c2ff76fd53bfedc100` |
| Test | `06495c1a66fbb597c3b46d8252097d690395449e` |
| Docs / Final Tip | `a2bb7e4ef3a6645e7ceae53c537f59c5123eeb5c` |
