# H5-R5-R3-FU3 / FU3-R2-Final — B1 Contract Correction

| Field | Value |
|-------|-------|
| **Review base SHA** | `46cfc11bdec2f7f626761347d915f3c2fc462416` |
| **origin/main tip at package write** | `b280f7bf57580a98162c2204037b6144b0d0d998` (R3 production already shipped earlier for site test) |
| **Prior review tip** | `fcf5bd0f` (FU3-R1 package) |
| **Scope** | Test-only B1 correction in `scripts/test-di21-h-h3-r1-layer-soft-open.ts` |
| **This B1 fix** | Still **uncommitted** (review materials only in this package commit) |
| **Production code** | **Not modified** this round |
| **R4 / Live** | **NOT RUN** |
| **`public/sw.js`** | Git blob `37c5141667e127bee1bc17ed424643f6d6791827` |

## Decision (scheme 2)

**Keep unauthorized internal precomputed `plan`. Do not change production.**

| Concept | Meaning |
|---------|---------|
| `plan` | Internal precompute — **not** send authorization |
| `authorized_question` | Formally authorized ask allowed to send |
| `last_sent_question` | Successfully sent ask record |

Send boundary (Agent): `plan != null` **AND** `authorized_question != null`.

When Primary selects a non-SSOT Need:

- Primary result fail-closed (`understanding_model_failed` / `illegal_selected_need_id:…`)
- No authorized formal question
- Code Gate precompute must **not** become `authorized_question`
- No successful send record for the illegal Need
- No formal-ask budget increment

`turn.plan` may remain a Code Gate precompute object; that is **not** treated as authorization.

## B1 contract (FU3-R2-Final)

Test name: `B1: non-SSOT Primary Need never becomes authorized plan`

Mock Path:

- `selected_need_id: "need:does:not:exist"`
- `formal_question: "这条问题不应被授权。"`

Asserts:

1. `authorized_question === null`
2. `outcome === "understanding_model_failed"`
3. `ask_error` matches `illegal_selected_need_id:need:does:not:exist`
4. `plan` may be null **or** unauthorized precompute — **not** forced null
5. Understanding / Session Path `selected_need_id` ≠ illegal Need
6. `last_sent_question` (if any) does not record illegal Need / illegal formal text
7. `session_asked_count` unchanged
8. If `plan` present, its `question_text` ≠ illegal formal question

## Suite results

| Suite | Result |
|-------|--------|
| H3-R1 layer-soft-open | **13 / 0 PASS** (incl. corrected B1) |
| R3 offline / H2 / H2-R3 / H3-R2 / Primary / H5-R1·R2·R3 | PASS |
| Report Information Needs | **33 / 8** — **NOT full green**; 8 CAS/E2E baseline-preexisting |
| `tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 (local verify) |
| `git diff --check` | exit 0 |

## Source review

[`DI21-H-H5-R5-R3-FU3-SOURCE-REVIEW.diff`](./DI21-H-H5-R5-R3-FU3-SOURCE-REVIEW.diff) vs `46cfc11b` for the three FU3 test paths (H3-R1 includes this B1 correction).

## STOP

Publishes **review materials only**. Uncommitted: B1 test fix on WT (and any other local dirt). No production edit this round. Await independent FU3 re-review.
