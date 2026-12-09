# DI21-H H3-R1-FU4 Implementation Notes

**Stage:** H3-R1-FU4 — Require Non-empty Blocking Need IDs.  
**Test-only. Stop after FU4 independent review. Do not start H3-R2 / H4.**

## Start HEAD

`39c15b73563d9c74cc9337c0e4958eb973964403`

## What changed

**Test-only.** No production logic changes.

`scripts/test-di21-h-h3-r1-layer-soft-open.ts` → `blockingNeedIdentityKeys()`:

- Before building `need_id|dir_id` keys, assert every `must_continue` DIR Need has a non-empty trimmed `need_id`.
- Rejects the empty-string collapse (`|DIR-…`) that could previously pass `deepEqual` when both sides lacked IDs.
- D3 still `deepEqual`s pre/post sets and pins the concrete key `need:dc:DIR-DEF-QUESTION|DIR-DEF-QUESTION`.

Path / E2 / A3–E1 unchanged.

## Evidence

- D3: `blocking_keys=["need:dc:DIR-DEF-QUESTION|DIR-DEF-QUESTION"]` · `path_ok=1` · `verdict=continue` · `outcome=planner_blocked`
- E2: `late_hits=1`

## Not changed

`adaptive-turn.ts` · Readiness · Blueprint · REPORT_INFORMATION_NEEDS · Layer Gate · Catalog fallback · Primary / PFA · models / Provider · DB · `public/sw.js`
