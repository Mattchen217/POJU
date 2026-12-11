# DI21-H H5-R5-R1 — Primary-Owned Constraint Metadata

| Field | Value |
|-------|-------|
| **Start HEAD** | `6b2d350c8917ce6db709da4acd13946a41511069` |
| **Production / Tests HEAD** | `5db0eb7e2c01329aa7d39d4a40fb1408e4a13a2c` |
| **Docs content HEAD** | `ce2a47951de0200ebf760296ed9aa207e6b918e0` |
| **Final HEAD (SHA-stamp tip)** | `4a0d735ca7cee0da5a0b07d6ee732d432965cebd` |
| **origin/main tip** | `0fe7619754274ab1b8e1a999cc63f9a1ca880ded` |
| **Branch** | `main` |
| **H5-R5-R1** | **awaiting independent review** (not auto-PASS) |
| **H5-R5-R2** | **NOT STARTED** |
| **H5-R4 Code Closure** | remains **PASS** |
| **Live Model E2E** | **NOT RUN** / out of scope |
| **Live / model API this round** | **0 requests** |
| **`public/sw.js`** | unchanged |

## Scope

Primary owns `constraint_category` + `rigidity` for Constraint writes. Code validates closed enums, preserves metadata through Pending Answer, and fail-closes at the DC writer. Not an Ordinary-turn Answer Interpretation redesign.

### Changed paths

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/types.ts` | Draft + UnresolvedItem metadata fields; `invalid_constraint_metadata` reason; reject terminal |
| `lib/poju/decision-intake/answer-interpretation-model.ts` | Parse/validate category+rigidity; item-level issue marker (no silent defaults) |
| `lib/poju/decision-intake/primary-qa-developer-prompt.ts` | Primary contract for Constraint metadata |
| `lib/poju/decision-intake/answer-interpretation.ts` | `answerEventFromModelDraft` uses Primary metadata; no production `constraintCategoryFor` / hard-coded rigidity |
| `lib/poju/decision-intake/pending-answer-resolution.ts` | Pending bind reuses stored Primary metadata |
| `lib/poju/decision-intake/apply-answer-to-dc.ts` | Writer re-validates; remove `?? "responsibility"` / `?? "hard"` |
| `lib/poju/decision-intake/adaptive-turn.ts` | Legacy/missing metadata bind → reject item (no bind loop) |
| `lib/poju/decision-intake/index.ts` | Export `isValidConstraintMetadata` |
| `scripts/test-di21-h-h5-r5-r1-primary-constraint-metadata-offline.ts` | H5-R5-R1 offline suite |
| `scripts/test-di21-h-h5-r2-pending-answer-primary.ts` | Constraint pending fixtures carry Primary metadata |
| `scripts/test-di21-h-h5-r4-fu9-audit-negatives-financial-offline.ts` | Pending bind proves Primary win over coste regex |
| `scripts/test-di21-h-h5-r4-fu8-final-code-closure-offline.ts` | Wire-check FU9 label |
| `docs/eastern-os/decision-intake-2.1/DI21-H-H5-R5-R1-DELIVERY-RECEIPT.md` | This receipt |

### Explicit non-goals

- `goalChangeTargetFromClause` / `normalizeComparable`
- Classification / certainty redesign
- Deleting deprecated `writesFor` / `classifyAnswer` (left unwired on production ordinary path)
- Second LLM / Live / model calls
- H5-R5-R2

## Ordinary Constraint path (after R1)

1. Primary emits `extracted_items[].constraint_category` + `rigidity` when `semantic_kind=constraint`
2. Parser validates enums; illegal/missing → `constraint_metadata_issue` (no coerce to responsibility/hard)
3. `answerEventFromModelDraft` writes ProposedWrite with Primary values, or item-level `invalid_constraint_metadata` (no companion RealityFact)
4. Estimated constraints park on pending **with** metadata preserved
5. `answerEventFromPendingBind` copies pending metadata into draft (no statement re-guess)
6. `applyAnswerEventToSessionDc` re-validates before mutation; rejects illegal Constraint writes

## Offline verification

| Suite | Result |
|-------|--------|
| H5-R5-R1 | 6 passed |
| H5-R4-FU8 | 7 passed |
| H5-R4-FU9 | 13 passed |
| H5-R1 / FU1–FU4 | 11 / 9 / 6 / 7 / 6 passed |
| H5-R2 | 19 passed |
| H5-R3 / FU1–FU2 | 14 / 13 passed |
| Primary single-call | ok |
| H5-R4-FU1–FU7 | 8 / 9 / 6 / 7 / 8 / 7 / 8 passed |
| `pnpm exec tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 |
| `git diff --check` | clean |

## STOP

Await independent **H5-R5-R1** review. Do not start H5-R5-R2. No Live/model calls.
