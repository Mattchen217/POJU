# DI21-H H5-R5-R2-FU1 — Pending Goal Target Rejection Audit Preservation

| Field | Value |
|-------|-------|
| **Start HEAD** | `4ea56bb7b9964a1d1dc79c932cc6417802da357a` |
| **Production / Tests HEAD** | `5b6bc43aaf2f2f57b1a139f0b4eff87cbba4f186` |
| **Docs content HEAD** | `a3653221f89f38c2c521dc097f72fb44a0002270` |
| **Final HEAD (SHA-stamp tip)** | `a3653221f89f38c2c521dc097f72fb44a0002270` |
| **origin/main tip (field)** | `a3653221f89f38c2c521dc097f72fb44a0002270` |
| **origin/main tip (actual)** | _(verify after push; may differ from field)_ |
| **Branch** | `main` |
| **H5-R5-R1 / FU1** | independently reviewed PASS; **not reopened** |
| **H5-R5-R2** | **awaiting independent review after FU1** (was NOT PASS for audit gap) |
| **H5-R5-R3** | **NOT STARTED** |
| **Live / model API this round** | **0 requests** |
| **`public/sw.js`** | unchanged |

## Defect fixed

Pending `awaiting_target` / `revise` paths invoked `extractGroundedProposedDecisionTarget()` but discarded `rejections` when Primary classified the turn as something other than `goal_change` (e.g. `clear_answer`). `answerEventFromModelDraft()` previously audited goal-quote rejections only inside `if (cls === "goal_change")`, and `interpret()` recorded `AnswerSourceRecord` from that event before pending logic ran — so invalid quotes could be rejected for control purposes without leaving a structured rejection audit.

## Production behavior after FU1

| Path | Rejection audit |
|------|-----------------|
| **Initial `goal_change`** | Shared validator in `answerEventFromModelDraft`; control item still goal_change-only; deduped rejection entries |
| **Pending `awaiting_target`** | Same event construction audits quote **before** `recordAnswerInterpretation`, regardless of classification |
| **Pending `revise`** | Same; invalid quote keeps prior proposal; rejection is on `AnswerEvent` + `AnswerSourceRecord` |

Rules preserved:

- Null/blank quote → absent target (not an invalid-quote rejection).
- Non-null invalid quote → `grounding_rejections` with `GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX = -1` + `grounding_rejected:…` notes.
- Valid quote under non-`goal_change` classification may be consumed by pending control only; **no** new control item; **no** Blueprint Apply from the quote alone.
- Authorization boundary unchanged (`pending_control_resolution` + `applyConfirmedGoalChange`).

## Changed paths

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/answer-interpretation.ts` | Always ground supplied `goal_change_target_quote` for audit; dedupe; control-item create stays goal_change-only |
| `lib/poju/decision-intake/adaptive-turn.ts` | Comments: audit already on event before pending consume |
| `scripts/test-di21-h-h5-r5-r2-primary-goal-target-extraction-offline.ts` | Tests J/K/L + duplicate-rejection asserts; A–I retained |
| `docs/eastern-os/decision-intake-2.1/DI21-H-H5-R5-R2-FU1-DELIVERY-RECEIPT.md` | This receipt |

## Offline verification

| Suite | Result |
|-------|--------|
| H5-R5-R2 A–L (+FU1) | 12 passed |
| H5-R5-R1 (+ writer A–E) | 10 passed |
| H5-R1 / FU1–FU4 | 11 / 9 / 6 / 7 / 6 passed |
| H5-R2 | 19 passed |
| H5-R3 / FU1–FU2 | 14 / 13 passed |
| H5-R4-FU8 / FU9 | 7 / 13 passed |
| `pnpm exec tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 |
| `git diff --check` | clean |

## Evidence notes

- Test **J**: `clear_answer` + ungrounded quote on awaiting_target → event + source-record rejection index `-1`, reason `source_quote_not_grounded`; no target; no Blueprint.
- Test **K**: same under revise → old proposal identity/revision unchanged; rejection audited.
- Test **L**: valid quote under `clear_answer` consumed by pending paths; no new goal_change control item minted from classification alone.
- Test **D**: initial + clear_answer unit path → exactly one rejection entry (no duplicates).

## STOP

Await independent H5-R5-R2 review after FU1. Do not start H5-R5-R3.
