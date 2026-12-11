# H5-R5-R3-FU3 / FU3-R1 — Test-only Release Gate Alignment

| Field | Value |
|-------|-------|
| **Review base SHA** | `46cfc11bdec2f7f626761347d915f3c2fc462416` |
| **Current origin/main tip** | `5470dc3c3877de9b408aa98f25949f7990f61155` (prior FU3 review-package commit) |
| **Scope** | **Test files only** — 3 scripts |
| **FU3 / FU3-R1 test changes** | Still **uncommitted** |
| **R3/FU1/FU2 production** | Still **uncommitted** |
| **R4 / Live Luna / OpenRouter** | **NOT RUN** |
| **`public/sw.js`** | Git blob `37c5141667e127bee1bc17ed424643f6d6791827` |

## FU3-R1 correction (independent review NOT PASS)

Independent review found three fixtures that incorrectly renamed Legacy Understanding `next_question.selected_candidate_id` → `formal_question`.

**Restored (Legacy Understanding contract only):**

1. `scripts/test-understanding-context-integrity.ts` — mustAsk fixture `next_question.selected_candidate_id: null` (kept `question_text` / `rationale`)
2. Same file — applyUnderstanding overlay fixture `next_question.selected_candidate_id: null` (kept `question_text` / `rationale`)
3. `scripts/test-di2-report-information-needs.ts` — model-overlay fixture `next_question.selected_candidate_id: null` (kept `rationale`)

**Unchanged on purpose:**

- `scripts/test-di21-h-h3-r1-layer-soft-open.ts` — Primary `investigation_path.formal_question` / `selected_need_id` migration remains
- No merge of Primary Path ↔ Legacy Understanding interfaces
- No CAS assertion relaxation

## Review package contents

- [`DI21-H-H5-R5-R3-FU3-SOURCE-REVIEW.diff`](./DI21-H-H5-R5-R3-FU3-SOURCE-REVIEW.diff) — unified diff **vs `46cfc11b`**, **only** these three paths:
  1. `scripts/test-di21-h-h3-r1-layer-soft-open.ts`
  2. `scripts/test-understanding-context-integrity.ts`
  3. `scripts/test-di2-report-information-needs.ts`

## Suite results

| Suite | Result | Verdict |
|-------|--------|---------|
| H3-R1 layer-soft-open | **13 passed / 0 failed** | **PASS** |
| understanding-context-integrity | **13 passed / 0 failed** | **PASS** |
| di2-report-information-needs | **33 passed / 8 failed** | **NOT full green** |

**Do not treat Report Information Needs 33/8 as a complete PASS.**

## Report Information Needs — baseline对照 (`2532476a`)

| Test name | Baseline | After FU3-R1 | Class |
|-----------|----------|--------------|-------|
| model overlay cannot override must_continue | FAIL | **PASS** (PPI fixture + legacy `selected_candidate_id`) | Fixture defect |
| CAS reserve: real MemorySessionAuthorityStore concurrent last slot | FAIL | FAIL | Pre-existing |
| reserve reject: stale working budget cannot overwrite authoritative claims | FAIL | FAIL | Pre-existing |
| reserve reject: preserves this-turn core increment while keeping auth claims | FAIL | FAIL | Pre-existing |
| reserve reject: core advance kept without stale asked/depth overwriting auth | FAIL | FAIL | Pre-existing |
| reserve reject: equal-core longer work ledger missing auth turn id keeps auth | FAIL | FAIL | Pre-existing |
| reserve reject: core-advance missing auth event id keeps auth ledger | FAIL | FAIL | Pre-existing |
| reserve reject: authoritative null last_sent_question clears working residue | FAIL | FAIL | Pre-existing |
| e2e: reserve → guard → outbound → finalize → commit uses post-reserve revision | FAIL | FAIL | Pre-existing |

## Other verification

| Check | Result |
|-------|--------|
| R3 offline / H2 / H2-R3 / H3-R2 / Primary / H5-R1·R2·R3 | PASS |
| `tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 |
| `git diff --check` (3 test files) | exit 0 |

## STOP

This commit publishes **FU3-R1 review materials only**. The three test-file edits and R3/FU1/FU2 production remain **uncommitted**. Await independent FU3-R1 re-review. Do not ship production or start R4.