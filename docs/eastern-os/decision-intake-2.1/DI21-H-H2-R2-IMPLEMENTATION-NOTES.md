# DI21-H H2-R2 Implementation Notes

**Stage:** H2-R2 — Final Ask / Investigation Path Consistency. **Stop after H2-R2. Do not enter H3/H4.**

## Start HEAD

`df6d58df2284f196b86a70d892a564cbdc5ee879` (H2-R1 Tip)

## What changed

### 1. Shared formal-ask → eligible-need resolver

- Added `resolveFormalAskCandidateNeed()` and `decideOrdinaryFormalAskAuthorization()` in `report-need-primary-contract.ts`.
- Candidate must be in the post-DC legal set, have `need_ids`, and map to a need that passes `needEligibleForImmediateAsk()` (rejects `not_relevant` / `already_sufficient` / `relevant_later`, inactive applicability, non-askable source/ask_policy).
- `must_ask` is an obligation signal only — it never waives need mapping.

### 2. Code Gate + Init path parity

- Ordinary and Init branches in `adaptive-turn.ts` both call `decideOrdinaryFormalAskAuthorization()` after preference / placeholder handling.
- When Code Gate is the authorized ask: Path `selected_candidate_id` / `selected_need_id` sync with reason `mandatory_code_gate_fallback`; contradictory deferred / not_relevant / already_sufficient entries for that need are cleared.
- When Gate cannot map to an eligible Need: no formal question; Path selected pair cleared; natural response preserved.
- `continueEnrichAfterPrimary()` applies the same ordinary decision; refuses leftover Gate plans that fail the resolver.
- Conflict clarification / pending / intake-control plans keep dedicated authority and are not forced through the ordinary Gate mapping.

### 3. PFA provenance preserve-all

- `attachPersonalFeatureMetaToMessage()` now uses `resolveMessageProvenance()` and never overwrites a recognized existing provenance kind.
- Untagged empty → `pfa_display_only`; untagged non-empty → `legacy_unknown`.
- No content-wording or role-alone inference.

### 4. Blueprint off-DC DIR assessment parity

- Second Blueprint-scoped DIR loop in `understanding-state.ts` now passes `carriedDerived.report_need_assessment` into `isDirBlockingNeedActive()` — same as the on-DC loop.

## Unchanged (hard constraints)

- No `public/sw.js` change
- No model / provider / routing / High / timeout / token / fallback config changes
- Exactly one Primary LLM + existing parallel PFA; no third LLM
- No DB migration
- INPUT 8 / OUTPUT 8 / intake-layer hard filters / topic classifier / Blueprint rebuild logic unchanged
- R1 persistence, Coverage, evidence-anchor, and parser repairs preserved

## SHAs

| Item | SHA |
| --- | --- |
| Start HEAD | `df6d58df2284f196b86a70d892a564cbdc5ee879` |
| Implementation | `d22af1e490434df9f5d708739835e7af6666597e` |
| Test | `558c24971dd1c1f3c785a0d24dec25c6644e0f46` |
| Docs | `22a72372aace64e28a7dd39aace8d95fbc3c59f7` |
| Final Tip | `b1e0a90d958e4be0e62d5eb81c6aa1695771a0f7` |

Final Tip is identical in Notes and Receipt (`b1e0a90d…`). Compare is Start → Final Tip. No stale / placeholder SHAs.
