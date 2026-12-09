# DI21-H H2-R4 Implementation Notes

**Stage:** H2-R4 — Deterministic Production-Path Rejection Regression. **Stop after H2-R4. Do not enter H3/H4.**

## Start HEAD

`6985eee98877856215a04cee892ca1f2a0b3d930`

## What changed

### Test-only inject (production default unchanged)

Added `AdaptiveTurnTestHooks.formalAskFinalValidationInject` consumed only inside `continueEnrichAfterPrimary()` when set:

- `force_not_in_ranked_set` — after Need auth, force `candidate_not_in_ranked_set` via `askAuthFailed`
- `force_scope_budget_reject` — after Need auth + ranked hit, force `scope_budget_reject:<code>`
- `force_code_gate_final_reject` — after Code Gate Need authorize, force `askAuthFailed`
- `force_no_formal_ask` — clear leftover Gate plan so empty prefs finish with no formal ask

### Deterministic production tests

Rewrote `scripts/test-di21-h-h2-r3-final-ask-path.ts` scenarios A–F with single expected outcomes (no dual-PASS if/else). Ordinary picks CONSTRAINTS candidates so prefs survive post-DC; Init uses `init_only`.

### Core auth / Path helpers

Not modified: `buildAskAuthorizationRejectedResult`, `clearInvestigationPathSelectedPair`, `resolveFormalAskCandidateNeed`, `decideOrdinaryFormalAskAuthorization`.

## SHAs

| Item | SHA |
| --- | --- |
| Start HEAD | `6985eee98877856215a04cee892ca1f2a0b3d930` |
| Implementation | `c75c12833013223497cbf970cbfc40fc68409c28` |
| Test | `f1fbe6b32cb96064cda56bc66659d151aef6c865` |
| Docs / Final Tip | `f1a3302672724013e8f4e4b70bffe6ad0ac1529e` |