# DI21-H H3-R1-FU2 Delivery Receipt

**Stage:** H3-R1-FU2 complete — stop for independent review. **Do not start H3-R2 / H4.**

## SHAs

| Item | Value |
| --- | --- |
| Start HEAD | `ffd515d466a9031069649b9d56bc43fc0140d916` |
| Production implementation SHA | `eaa581b80f359e71a5b805751ac2d67e14f51189` |
| Test SHA | `3c3f7f822f9e5eeefccd1db3c8198a66685c9ff7` |
| Docs SHA | `52c50b1dd57dfa5852830fdf38889bcedc3aecc0` |
| Final Tip (Docs SHA) | `52c50b1dd57dfa5852830fdf38889bcedc3aecc0` |
| tip-lock / current main HEAD | `a75d43f35afd470b61d810e640bb76f30113a6fa` |

Compare: https://github.com/Mattchen217/POJU/compare/ffd515d466a9031069649b9d56bc43fc0140d916...52c50b1dd57dfa5852830fdf38889bcedc3aecc0

## Changed files

- `lib/poju/decision-intake/adaptive-turn.ts` (plan INPUT-8 promotion only)
- `scripts/test-di21-h-h3-r1-layer-soft-open.ts`
- `docs/eastern-os/decision-intake-2.1/DI21-H-H3-R1-FU2-IMPLEMENTATION-NOTES.md`
- `docs/eastern-os/decision-intake-2.1/DI21-H-H3-R1-FU2-DELIVERY-RECEIPT.md`

## Strict proofs

| Test | Result | Evidence |
| --- | --- | --- |
| A3 | **PASS** | code=`problem_understanding` pick=`desired_outcome` |
| A4 | **PASS** | code=`desired_outcome` pick=`report_details` |
| B2 | **PASS** | `final_understanding_review` refuses formal ask with legal candidates present |
| C | **PASS** | `cf_opt_open` clarification mode |
| D1 | **PASS** | P0/P1/P2 SSOT + Blueprint |
| D2 | **PASS** | Primary pick not `cq_fallback_*` |
| D3 | **PASS** | layer=`problem_understanding` primary_legal=`0` blocking=`1` verdict=`continue` outcome=`planner_blocked` |
| E1 | **PASS** | real=`19` legal_out=`8` |
| E2a/b/c | **PASS** | real=`19` omit/first/late out=`8`; **late_hits=`1`**; plan0=`cq_dir_DIR-EDU-PATH` |

H3-R1-FU2 suite: **13 passed, 0 failed**

## Regressions

| Suite | Result |
| --- | --- |
| H2-R6 A–F | **PASS** (6) |
| H2 contract | **PASS** (33) |
| G Primary reply decouple | **PASS** (11) |
| Primary QA single-call | **PASS** |
| tsc | **PASS** |
| build | **PASS** |
| `public/sw.js` | **No** |
| Model routing / Provider / DB | **No** |
| REPORT_INFORMATION_NEEDS / Blueprint / Layer Gate / Readiness formulas | **No** |
| Browser / Luna E2E | **Not run** |

## Scope reminder

Still on **H3-R1**. Close H3-R1 only after FU2 independent review PASS; then enter H3-R2 candidate completeness.
