# DI21-H H3-R1-FU3 Implementation Notes

**Stage:** H3-R1-FU3 — D3 Blocking Need Identity & Strict Path Equality.  
**Test-only. Stop after FU3 independent review. Do not start H3-R2 / H4.**

## Start HEAD

`30e089040cbfe83c20d1274dda7f3eafa0d975a3`

## What changed

**Test-only.** No production logic changes (`adaptive-turn.ts` untouched).

`scripts/test-di21-h-h3-r1-layer-soft-open.ts` D3 only:

| Item | Change |
| --- | --- |
| Blocking Need identity | Pre/post extract `must_continue` DIR Needs as sorted unique `need_id\|dir_id` keys; `assert.deepEqual` — no count-only pass |
| Path equality | Removed dual-absence branch; always `assertSessionPathEqualsReturned(turn)`; selected pair remains null |
| Fixture | Seed version-valid `investigation_path` (null selected pair) so Path survives `planner_blocked` carry-forward (Primary enrich is skipped for that outcome by design) |

Preserved FU2 E2a/b/c (`late_hits===1`) and FU1 A3/A4/B2/C/D1/D2/E1.

## Evidence

- D3 blocking keys pre=post: `["need:dc:DIR-DEF-QUESTION|DIR-DEF-QUESTION"]`
- D3: `path_ok=1`, `verdict=continue`, `outcome=planner_blocked`, `primary_legal=0`
- E2: `late_hits=1`

## Not changed

Production code · Readiness · Blueprint · REPORT_INFORMATION_NEEDS · Intake Layer Gate · Catalog fallback · Primary prompt / PFA · models / Provider · DB · `public/sw.js`
