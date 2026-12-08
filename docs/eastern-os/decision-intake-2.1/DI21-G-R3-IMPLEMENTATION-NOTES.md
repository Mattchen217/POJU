# DI21-G-R3 Implementation Notes

**Task:** Primary failure audit stage accuracy + production-path regression tests + G3 unknown-marker assert.  
**Not a redesign.**

| Item | SHA |
| --- | --- |
| Start HEAD | `18c74f437244b03002b72bd3702fdf84b137823e` |
| Implementation | `901a856e419858ae9218c6f4b072cdeca206774d` |
| Test | `2e7954e29ef4469676328cf2dbf36ed54a1d1620` |
| Docs | `25e5aa30288d27bc1f98a7299df1570b52963257` |
| Final Tip | **see delivery receipt Git HEAD** (not self-embedded) |

**Parent chain through Docs:** `18c74f43` → `901a856e` → `2e7954e2` → `25e5aa30` → Tip(HEAD).

## G2 — Primary failure partial audit

`parsePrimaryQaModelOutput` now returns stage-accurate `primary_partial` on every failure:

| Stage failure | natural | understanding | formal_ask |
| --- | --- | --- | --- |
| invalid JSON / no object | unavailable | not_evaluated | not_required |
| answer_interpretation fail | from early validate | **not_evaluated** | not_required |
| understanding fail | from early validate | **invalid** | not_required |
| final response validate fail | invalid/unavailable | validated (already ran) | not_required |
| transport / hook throw | unavailable | not_evaluated | not_required |

`naturalResponseAuditFromValidation`: empty/missing body → `unavailable`; explicit reject → `invalid`; pass → `validated`.

`adaptive-turn` Primary-fail paths (enrich + joint AI `interpretationFailureResult`) propagate parser/transport `primary_partial` and salvage only when `natural_response === "validated"`.

`formal_ask` is **not_required** on Primary fail (authorization never ran). R2 success/reject paths unchanged.

### Agent natural-reply gate

Early M1 “no authorized question” fail-closed now skips when `model_response_text` is present, so DI21-G salvage/natural-only composition can run.

## G3

Unknown-marker SSR assert requires fallback text `玄玄玄玄` (not surrounding “说明” alone).

**Browser hover/click E2E: not run — unverified.**

## Tests

- `test-di21-g-r3-production-partial-audit.ts` — `runAdaptiveQuestionTurn` + `handleUserMessage` meta
- Existing R2 helper tests retained
- Evidence SSR unknown-marker tightened

## Boundaries unchanged

Privacy, Primary/PFA parallel, model/Provider/High/tokens, `public/sw.js`, no Supabase migration.
