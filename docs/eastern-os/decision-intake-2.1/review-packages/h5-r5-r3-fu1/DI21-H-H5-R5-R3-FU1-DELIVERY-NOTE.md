# H5-R5-R3-FU1 — Send-guard / Need-trace / acceptance fixes

| Field | Value |
|-------|-------|
| **Base / origin/main** | `2532476aca974cdc85acd9aade4c22f683167ca2` |
| **Working tree** | UNCOMMITTED on `main` |
| **Status** | R3 was NOT PASS; FU1 applied for independent re-review |
| **Commit / push** | **NOT DONE** |
| **R4** | **NOT STARTED** |
| **Live / Luna / OpenRouter** | **0** |
| **`public/sw.js`** | Restored to HEAD blob after `pnpm build` regenerated it under assume-unchanged |

## FU1 fixes (review findings)

1. **`continueEnrichAfterPrimary` no longer writes `last_sent_question`.** Only `next_question_plan` + `investigation_path`. Send/budget/idempotency stay with `guardAndAttachAuthorizedQuestion`.
2. **`last_sent_question.need_ids` + `AnswerSourceRecord.authorized_need_ids`** copied from the successfully sent Plan (historical missing → `[]`).
3. **`computeMustAsk`:** `undefined` = Primary (no pool); explicit empty `Set` = no dir must_ask.
4. **Dedicated authority:** clear ordinary Path pair; do not fail ordinary must_ask; Prompt states priority.
5. **Verbatim formal_question:** surrounding whitespace rejected (not silently trimmed).
6. **R3 offline suite** expanded for out-of-pool, attach/send, ASR Need IDs, model_judged, Code Gate null, dedicated pending.

## Review package

- Full unified diff vs base: [`DI21-H-H5-R5-R3-FU1-SOURCE-REVIEW.diff`](./DI21-H-H5-R5-R3-FU1-SOURCE-REVIEW.diff)

## Verification (this FU1 round)

| Suite | Result |
|-------|--------|
| `test-di21-h-h5-r5-r3-primary-owned-investigation-path-offline.ts` | 19 passed, 0 failed |
| H2-R3 / H2 contract / H3-R2 | green |
| Primary single-call | ok |
| H5-R1 pending-control / H5-R2 pending-answer | green |
| H5-R3 catalog-conflict | 13 passed, 0 failed |
| `tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 |
| `git diff --check` | exit 0 |

## STOP

Await independent **H5-R5-R3-FU1** re-review. **Do not commit / push / start R4.**
