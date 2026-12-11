# DI21-H H5-R5-R1-FU1 — Atomic DC Writer Rejection for Invalid Constraint Metadata

| Field | Value |
|-------|-------|
| **Start HEAD** | `4124ac49672488f379f7e69e4105ea6d363cf3f7` |
| **Production / Tests HEAD** | `b0794b9cbae957df73bc15d906b15aa6869f8199` |
| **Docs content HEAD** | `96adc583aafb606940f7160ede5d961b8f1b708c` |
| **Final HEAD (SHA-stamp tip)** | `570da49c3f8dd6352c4f156e805666d06c7a703a` |
| **origin/main tip (field)** | `72ea5ae34d9384e243baba5cd9cf0857adf8c29b` |
| **origin/main tip (actual)** | `bb20a7e9f5024ca93f7faf18da16ed28deff0f08` |
| **Branch** | `main` |
| **H5-R5-R1** | **awaiting independent review after FU1** (not auto-PASS) |
| **H5-R5-R2** | **NOT STARTED** |
| **H5-R4 Code Closure** | remains **PASS** |
| **Live / model API this round** | **0 requests** |
| **`public/sw.js`** | unchanged |

## Defect fixed

`applyAnswerEventToSessionDc` previously filtered illegal Constraint ProposedWrites and continued applying RealityFacts from the same event (partial mutation).

**Atomic rule (FU1):** if any `proposed_writes` entry is `kind=constraint` with missing/illegal `constraint_category` or `rigidity`, return immediately with `applied: false`, `skipped_reason: "invalid_constraint_metadata"`, empty write IDs, and the **exact original session** — before any DC mutation.

Upstream `answerEventFromModelDraft` item-level isolation is unchanged: invalid extracted Constraint → unresolved only; independent valid RealityFact items still produce ProposedWrites and can apply.

## Changed paths

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/apply-answer-to-dc.ts` | Atomic event-level rejection; remove `writesForApply` filter-and-continue |
| `scripts/test-di21-h-h5-r5-r1-primary-constraint-metadata-offline.ts` | Writer tests A–E (alone, companion, independent, upstream isolation, valid) |
| `docs/eastern-os/decision-intake-2.1/DI21-H-H5-R5-R1-FU1-DELIVERY-RECEIPT.md` | This receipt |

## Offline verification

| Suite | Result |
|-------|--------|
| H5-R5-R1 (incl. FU1 writer A–E) | 10 passed |
| H5-R1 / FU1–FU4 | 11 / 9 / 6 / 7 / 6 passed |
| H5-R2 | 19 passed |
| H5-R3 / FU1–FU2 | 14 / 13 passed |
| H5-R4-FU8 / FU9 | 7 / 13 passed |
| Primary single-call | ok |
| `pnpm exec tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 |
| `git diff --check` | clean |

## STOP

Await independent H5-R5-R1 review after FU1. Do not start H5-R5-R2.
