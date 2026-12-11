# DI21-H H5-R5-R2 — Primary-Owned Goal Change Target Extraction

| Field | Value |
|-------|-------|
| **Start HEAD** | `0ce4a5192e378a3a4da94bc04ddc836f66f18172` |
| **Production / Tests HEAD** | `738fe6ac8dd4246ee8ffb07b57f532d471dae4fa` |
| **Docs content HEAD** | `8a9ff4e2bde5a4d650dc4e24bbbef571e1fef05c` |
| **Final HEAD (SHA-stamp tip)** | `c13c14c549e6d6dda864b6c49c65bef9461aa54e` |
| **origin/main tip (field)** | `c13c14c549e6d6dda864b6c49c65bef9461aa54e` |
| **origin/main tip (actual)** | _(verify after push; may differ from field)_ |
| **Branch** | `main` |
| **H5-R5-R1 / FU1** | independently reviewed PASS; **not reopened** |
| **H5-R5-R2** | **awaiting independent review** |
| **H5-R5-R3** | **NOT STARTED** |
| **Live / model API this round** | **0 requests** |
| **`public/sw.js`** | unchanged |

## Objective

Move goal-change target extraction from language-specific code grammar (`GOAL_TARGET_INTRODUCER_RE` / `goalChangeTargetFromClause` / definition_patch strip) to Primary Q&A.

**Division of labor after R2:**

- **Primary** identifies which exact user-authored contiguous span expresses the proposed new decision target (`goal_change_target_quote`).
- **Code** validates the quote via `locateSourceQuote`, persists the exact original substring as `proposed_decision_target`, and continues to require formal confirmation before Blueprint Apply.

## Production call paths verified

| Path | Behavior |
|------|----------|
| **A. Initial `goal_change`** (`answerEventFromModelDraft`) | Grounds `draft.goal_change_target_quote`; stores exact source substring; preserves `target_source_turn_id` / `target_source_statement` |
| **B. Pending `awaiting_target`** (`adaptive-turn`) | Same Primary response; grounds quote against clarification answer; no second LLM; absent/invalid → remains unresolved |
| **C. Pending `revise`** (`adaptive-turn`) | Grounds revised quote; `reviseGoalChangePending` provenance unchanged; missing/ungrounded quote keeps old proposal |

## Grounding / failure behavior

1. Null / blank quote → no target (awaiting_target / unresolved note).
2. Quote not locatable in raw statement → reject (`source_quote_not_grounded`); audit via `grounding_rejections` with `GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX = -1` (not a fake extracted-item row).
3. Quote / located span over length limits → reject; **never truncate** into an accepted shorter string.
4. Success → exact original substring from the raw statement (no prefix/suffix strip).
5. **No fallback** to `definition_patch`, `item.text`, whole statement, or inferred target.

## Authorization boundary (unchanged)

`goal_change_target_quote` never confirms, never mutates `DecisionContext.definition` / Blueprint / DIR scope, never marks facts confirmed, and never bypasses `pending_control_resolution` or `applyConfirmedGoalChange()`.

## Changed paths

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/types.ts` | `ModelAnswerDraft.goal_change_target_quote` |
| `lib/poju/decision-intake/answer-interpretation-model.ts` | Parser + Answer Interpretation system prompt |
| `lib/poju/decision-intake/primary-qa-developer-prompt.ts` | Primary contract for target quote |
| `lib/poju/decision-intake/answer-interpretation.ts` | Quote grounding validator; remove Chinese introducer grammar |
| `lib/poju/decision-intake/pending-answer-resolution.ts` | Draft field on bind path |
| `docs/eastern-os/decision-intake-2.1/PRIMARY-QA-JOINT-SCHEMA.md` | Schema inventory |
| `scripts/test-di21-h-h5-r5-r2-primary-goal-target-extraction-offline.ts` | Offline Tests A–I |
| Fixtures / R1–R2 regression hooks | Wire `goal_change_target_quote` into Primary stubs |

## Offline verification

| Suite | Result |
|-------|--------|
| H5-R5-R2 (A–I) | 9 passed |
| H5-R5-R1 (+ FU1 writer A–E) | 10 passed |
| H5-R1 / FU1–FU4 | 11 / 9 / 6 / 7 / 6 passed |
| H5-R2 | 19 passed |
| H5-R3 / FU1–FU2 | 14 / 13 passed |
| H5-R4-FU8 / FU9 | 7 / 13 passed |
| `pnpm exec tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 |
| `git diff --check` | clean |

## Explicit non-goals (honored)

- No R1 / FU1 reopen; no R3 start.
- No `normalizeComparable()` bundling.
- No second LLM; no language-specific keyword/prefix tables.
- No Live / Luna / OpenRouter calls.

## STOP

Await independent H5-R5-R2 review. Do not start H5-R5-R3.
