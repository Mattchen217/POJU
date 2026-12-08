# DI21-G-R4 Implementation Notes

**Task:** Short-response audit classification + preserve post-DC preference audit through Code Gate + deterministic production-path tests.  
**Not a redesign.** G1 / R1 / G3 left untouched.

| Item | SHA |
| --- | --- |
| Start HEAD | `f77f2d2b44bb7e1301de2fc2d144ee66daa9604a` |
| Implementation | `ec20bb7bb781196886f72df2798a609e96d8a5c3` |
| Test | `becf182a963e805317ee0b5b6aef7cdec65bc71f` |
| Docs | `f40bbd8c28321d196809a6e9865ce45125ee952f` |
| Final Tip | **see delivery receipt Git HEAD** (not self-embedded) |

## G2 — Short body `invalid` vs empty `unavailable`

`validatePrimaryNaturalResponse`:

| Input | reason |
| --- | --- |
| non-string | `response_not_string` |
| `""` / whitespace-only | `empty_response_text` |
| non-empty, trim length &lt; 8 | `response_too_short` |
| other rejects (JSON / fence / markers / too long) | existing reasons |

`naturalResponseAuditFromValidation`:

- `response_not_string` / `empty_response_text` → `unavailable`
- `response_too_short` and other rejects → `invalid`
- ok → `validated`

## G2 — Code Gate must not overwrite post-DC audit

`auditWhenCodeGateAuthorized({ prefs_structurally_valid_at_parse })`:

| prefs valid at parse | audit |
| --- | --- |
| true (died post-DC) | `valid` / `rejected` / `authorized` |
| false | `invalid` / `not_required` / `authorized` |

Wired on **both** ordinary (`preferenceErrorPostDc && authorized`) and Init (`preferenceError && authorized`) branches. Pref validity is captured **before** adjusted prefs are cleared. Init also shares the offline-placeholder vs Gate pick-clear rule with the ordinary stash path.

## Tests

`scripts/test-di21-g-r4-audit-semantics.ts` — production `runAdaptiveQuestionTurn` / parser / `handleUserMessage`:

- A ordinary post-DC death + Gate → `valid/rejected/authorized`
- B init placeholder-death + Gate → `valid/rejected/authorized`
- C parser-invalid prefs + Gate → `invalid/not_required/authorized`
- D readiness `can_ask=false` (hard-budget fixture) → ask stages `not_required`
- E short body → `invalid`, no salvage
- F transport → `unavailable`
- G assistant meta matches composition

R3 test #1 updated to R4 Gate audit (`valid/rejected/authorized` when Gate wins after post-DC death).

## Browser E2E

**Not run — unverified.**

## Boundaries unchanged

Privacy / PFA isolation, Primary∥PFA, model/Provider/High/tokens/fallback, DC/DIR/DDR/Readiness/Freeze, `public/sw.js`, no Supabase migration. No third LLM.
