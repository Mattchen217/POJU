# DI21-G-R5 Implementation Notes

**Task:** Distinguish genuine post-DC candidate rejection from Code Gate offline-placeholder override in Primary partial audit.  
**Not a redesign.** G1 / G3 / R4 short-body classification left untouched.

| Item | SHA |
| --- | --- |
| Start HEAD | `a29ac50bbbadaf223c8e7f799597027cf62221d4` |
| Implementation | `bf74fdefb60becc7744c2416513f7863d1aa4553` |
| Test | `e395f921c55a443a3e9478ec59e60457e6adc697` |
| Docs | `3070de53fe2d9fcdb93174a9fd5a1ad713c549ba` |
| Final Tip | **see delivery receipt Git HEAD** (not self-embedded) |

## Audit clear causes

`auditWhenCodeGateAuthorized({ clear_cause })`:

| `clear_cause` | question_preferences | post_dc_candidate_validation | formal_ask |
| --- | --- | --- | --- |
| `candidate_rejected_after_dc` | valid | rejected | authorized |
| `gate_overrode_placeholder` | valid | **passed** | authorized |
| `parser_preferences_invalid` | invalid | not_required | authorized |

Ordinary and Init paths both record the clear cause **before** clearing `picked` for Gate wording override. Final empty prefs alone no longer imply `rejected`.

## Init note

Init Primary runs **after** DC update and already sees the current legal candidate set. There is no genuine pre/post-DC preference revalidation split on Init. The Init placeholder fixture is Gate overriding offline-placeholder wording (`valid/passed/authorized`), not post-DC candidate death.

## Tests

`scripts/test-di21-g-r4-audit-semantics.ts` (R5 assertions):

- A genuine ordinary post-DC death → `valid/rejected/authorized`
- A2 ordinary placeholder override → `valid/passed/authorized`
- B Init placeholder override → `valid/passed/authorized` (not described as post-DC rejection)
- C parser-invalid + Gate → `invalid/not_required/authorized`
- D–G retained (readiness, short body, transport, agent meta)

## Browser E2E

**Not run — unverified.**

## Boundaries unchanged

Privacy / PFA, Primary∥PFA, model/Provider/High/tokens, DC/DIR/DDR/Readiness/Freeze, `public/sw.js`, no migration. No third LLM.
