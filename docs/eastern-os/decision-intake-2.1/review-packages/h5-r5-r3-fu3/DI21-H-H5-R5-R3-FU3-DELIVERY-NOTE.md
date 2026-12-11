# H5-R5-R3-FU3 — Test-only Release Gate Alignment

| Field | Value |
|-------|-------|
| **Review base SHA** | `46cfc11bdec2f7f626761347d915f3c2fc462416` |
| **origin/main at package write** | `46cfc11bdec2f7f626761347d915f3c2fc462416` |
| **Scope** | **Test files only** — 3 scripts |
| **FU3 test changes** | Still **uncommitted** (not in this review-package commit) |
| **R3/FU1/FU2 production** | Still **uncommitted** |
| **R4 / Live Luna / OpenRouter** | **NOT RUN** (`transport_blocked` recorded; no Live call) |
| **`public/sw.js`** | Git blob `37c5141667e127bee1bc17ed424643f6d6791827` |

## Review package contents

- [`DI21-H-H5-R5-R3-FU3-SOURCE-REVIEW.diff`](./DI21-H-H5-R5-R3-FU3-SOURCE-REVIEW.diff) — unified diff **vs `46cfc11b`**, **only** these three paths:
  1. `scripts/test-di21-h-h3-r1-layer-soft-open.ts`
  2. `scripts/test-understanding-context-integrity.ts`
  3. `scripts/test-di2-report-information-needs.ts`

No production / Prompt / Catalog / SSOT / state-machine files in the FU3 diff.

## Suite results (before → after FU3 test alignment)

| Suite | Before | After | Verdict |
|-------|--------|-------|---------|
| H3-R1 layer-soft-open | 9 passed / 4 failed | **13 passed / 0 failed** | **PASS** |
| understanding-context-integrity | 12 passed / 1 failed | **13 passed / 0 failed** | **PASS** |
| di2-report-information-needs | 32 passed / 9 failed | **33 passed / 8 failed** | **NOT full green** |

**Do not treat Report Information Needs 33/8 as a complete PASS.** PPI fixture failure fixed (+1); remaining 8 are pre-existing vs baseline.

## Report Information Needs — baseline对照 (`2532476a` via `git archive`)

| Test name | Baseline | R3 WT after FU3 fixture | Class |
|-----------|----------|-------------------------|-------|
| model overlay cannot override must_continue | FAIL | **PASS** | Fixture defect (missing `personal_pattern_insight`); also failed on baseline |
| CAS reserve: real MemorySessionAuthorityStore concurrent last slot | FAIL | FAIL | Pre-existing (baseline also fails) |
| reserve reject: stale working budget cannot overwrite authoritative claims | FAIL | FAIL | Pre-existing |
| reserve reject: preserves this-turn core increment while keeping auth claims | FAIL | FAIL | Pre-existing |
| reserve reject: core advance kept without stale asked/depth overwriting auth | FAIL | FAIL | Pre-existing |
| reserve reject: equal-core longer work ledger missing auth turn id keeps auth | FAIL | FAIL | Pre-existing |
| reserve reject: core-advance missing auth event id keeps auth ledger | FAIL | FAIL | Pre-existing |
| reserve reject: authoritative null last_sent_question clears working residue | FAIL | FAIL | Pre-existing |
| e2e: reserve → guard → outbound → finalize → commit uses post-reserve revision | FAIL | FAIL | Pre-existing |

No R3-only CAS regression. CAS assertions were **not** relaxed. Invariants (idempotent attach, budget reject without `last_sent_question`, Need IDs through ASR) unchanged.

## H3-R1 migration (A3/A4/B2/D2)

- A3/A4/D2: read `payload.report_information_needs.needs`; pick Blueprint-legal askable Need via `intakeLayerForDir` / DIR bind; set `selected_need_id` + natural `formal_question`; assert Primary USER has no `legal_candidates` / `legal_candidate_ids_presort` / `investigation_selection_bound_to_legal_candidates`.
- B2 (`can_ask=false`): assert those three pool fields absent; full SSOT still present; Path `selected_need_id` + `formal_question` null; no authorized ordinary plan.

## Understanding integrity

- Match title stem `用户可见输出长度与深度（硬` + `无中文字符地板`.
- Assert ban on fixed Chinese char floor + “长度由沟通需要与内容价值决定”.
- Removed obsolete “不少于 180 个中文有效字符”.

## Other verification

| Check | Result |
|-------|--------|
| R3 offline / H2 / H2-R3 / H3-R2 / Primary / H5-R1·R2·R3 | PASS |
| `tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 |
| `git diff --check` (3 test files) | exit 0 |

## STOP

This package commit publishes **review materials only**. FU3 test edits and R3/FU1/FU2 production remain uncommitted pending independent FU3 re-review. Do not start R4 / deploy / Live Model.
