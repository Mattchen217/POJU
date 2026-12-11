# H5-R5-R3-FU2 — Need Eligibility / SSOT Association Closure

| Field | Value |
|-------|-------|
| **Base start SHA** | `2532476aca974cdc85acd9aade4c22f683167ca2` |
| **Review-materials tip on origin/main** | `bdbb67c9` (FU1 package only; no R3 production) |
| **Working tree** | UNCOMMITTED on `main` (R3 + FU1 + FU2) |
| **Status** | R3 NOT PASS pending FU2 independent re-review |
| **Commit / push production** | **NOT DONE** |
| **R4** | **NOT STARTED** |
| **Live / Luna / OpenRouter** | **0** |
| **`public/sw.js`** | HEAD blob `37c5141667e127bee1bc17ed424643f6d6791827` == worktree; `git diff HEAD -- public/sw.js` clean |

## FU2 fixes (independent review findings)

1. **`resolvePrimarySelectedNeed` inherits intake eligibility** via shared `dcDirStillOpenForInvestigation`:
   - DIR must exist in current DC
   - reject `id_lifecycle === "deprecated"`
   - reject `current_state` `known` / `n_a`
   - reject when `isDirAnsweredForIntake` (covers unknown / declined / complete answers; keeps P0 `user_estimate` depth exception)
   - every Need DIR checked individually (not first-only)
2. **`computeMustAsk` Primary no-pool (`undefined`)** uses the same eligibility helper; legacy explicit `Set` (incl. empty) keeps historical intersection semantics (+ known/n_a skip when DC present).
3. **SSOT association fill** using `factRolesForDir()`:
   - `need:dc:05c-option-conflict` → `DIR-OPT-ON-TABLE` full Catalog roles
   - `need:dc:07b-observed-interaction` → `DIR-REL-DYNAMICS` full Catalog roles
   - ask_policy / applicability / report semantics unchanged
4. **`validateAskableDcNeedFactRoleCompleteness`** + integrity assert for askable DC Needs (Catalog present, complete required roles, no out-of-need DIR, no invalid/duplicate refs). Fail-fast at module load.

## Out of scope (unchanged)

- Agent send architecture / Prompt redesign / candidate-pool migration
- Readiness / Freeze / report delivery gates
- R4

## Review package

- Full unified diff vs base: [`DI21-H-H5-R5-R3-FU2-SOURCE-REVIEW.diff`](./DI21-H-H5-R5-R3-FU2-SOURCE-REVIEW.diff) (37 file headers; tracked + untracked R3 suite)

## Verification (this FU2 round)

| Suite | Result |
|-------|--------|
| `test-di21-h-h5-r5-r3-primary-owned-investigation-path-offline.ts` | 28 passed, 0 failed (incl. FU2 A–I) |
| `test-di21-h-h2-report-need-contract.ts` | 33 passed, 0 failed |
| H2-R3 / H3-R2 / Primary single-call | green |
| H5-R1 pending-control / H5-R2 pending-answer / H5-R3 catalog-conflict | green |
| `tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 |
| `git diff --check` | exit 0 |
| `public/sw.js` HEAD == worktree SHA | yes |

### FU2 coverage map

| ID | Assert |
|----|--------|
| A/B | unanswered Need authorizes; unknown / declined / confirmed answered reject |
| C | P0 single `user_estimate` stays open; second estimate closes |
| D | deprecated + missing DC DIR fail closed |
| E | Primary `computeMustAsk` respects eligibility; empty Set unchanged |
| F | `need:dc:05c-option-conflict` resolves with full roles |
| G | `07b` authorizes when page_07 active; rejects when inactive |
| H | integrity fails when required `fact_role_ref` removed; intact passes |
| I | Pending Answer / Pending Control / Conflict Clarification × `must_ask=true`: dedicated visible ask, ordinary Path pair null, must_ask not falsified |

## STOP

Await independent **H5-R5-R3-FU2** re-review.

- Do **not** commit / push R3+FU2 production code
- Do **not** start R4
- Review-only package files under this directory may be committed separately if the reviewer needs GitHub visibility (same pattern as FU1 `bdbb67c9`)
