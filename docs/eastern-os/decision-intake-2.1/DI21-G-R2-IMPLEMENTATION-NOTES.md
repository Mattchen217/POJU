# DI21-G-R2 Implementation Notes

**Task:** Partial audit semantics + evidence SSR test corrections after DI21-G-R1 review.  
**Not a redesign.** G1 unchanged. G2 Session cleanup / Understanding keep / reply independence unchanged in behavior.

| Item | SHA |
| --- | --- |
| Start HEAD | `15eaf92b9a54621faadd7eb8f1882d2658514d82` |
| Implementation | `af1122a607990be0843a27f40167b8426224e846` |
| Test | `979154b59f7df541c6063b5d650f5ac19f33f6d2` |
| Docs | `649fc99600aed243744c538332df6343992be1bc` |
| Final Tip | **see delivery receipt Git HEAD** (not self-embedded here) |

**Parent chain through Docs:** `15eaf92b` → `af1122a6` → `979154b5` → `649fc996` → Tip(HEAD).

## R1 tip receipt correction

R1 tip table incorrectly listed Final Tip as `e8356715` while main HEAD was `15eaf92b`, and omitted `15eaf92b` from the parent chain.  
GitHub Compare `8ead9451...15eaf92b` is **14 files, +800 / −63** (not −109).  
This round does **not** chase tip self-SHA inside the commit tree.

## G2 — PrimaryPartialSubstatus semantics

Added independent:

`post_dc_candidate_validation: passed | rejected | not_required | not_evaluated`

Also allowed `understanding: not_evaluated`.

Call sites now distinguish:

| Scenario | prefs | post-DC candidate | formal ask |
| --- | --- | --- | --- |
| Pref parse invalid | invalid | not_evaluated | rejected (if ask attempted) |
| Pref valid, candidate checks fail | valid | rejected | rejected |
| Pref valid, candidate ok, authorized | valid | passed | authorized |
| Pref invalid, Code Gate authorized | invalid | not_required | authorized |
| Readiness blocks ask | not_required | not_required | not_required |

`buildAskAuthorizationRejectedResult` requires an explicit `primary_partial` from the caller.  
`natural_response: "validated"` must reflect `validatePrimaryNaturalResponse` success at the call site — not whitespace/trim alone inside the helper.

Composition authority remains:

- `di2_natural_reply_displayed`
- `di2_authorized_ask_displayed`

## G3 — SSR tests

RichReadingText SSR now covers:

1. Same-id repeats (same para + cross-para)
2. >2 distinct terms in one para
3. Adjacent peel cluster (soft join + single interactive node)
4. Unknown raw `⟦t:...⟧` marker → plain fallback, no button, no raw marker
5. Independent `reading-p--evidence` class assert (no OR with button count)
6. Legacy density still stricter than evidence

**Browser hover/click/keyboard/portal E2E: not run this round — unverified.**

## Boundaries unchanged

Privacy (PFA IndexedDB only), Primary/PFA parallel once each, model/Provider/High/timeouts/tokens, `public/sw.js`, no Supabase migration.
