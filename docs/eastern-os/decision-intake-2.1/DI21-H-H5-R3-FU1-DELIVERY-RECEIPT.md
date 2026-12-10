# DI21-H H5-R3-FU1 — Delivery Receipt

**Start HEAD:** `1006c24343c7bb7552d224fefad6096d73d08def`  
**Branch:** `main` only  
**H5-R4:** not started  
**Browser / Luna E2E:** not run

## Findings fixed

1. **Fixed Topic Pack enum removed** from Primary B3b + JSON example. Catalog `legal_topic_codes` is the only legal code source. `TopicClassifyResult.topic_tags` is `string[]`; `LegacyTopicTag` is regex-classifier-only.
2. **Conflict Clarification** eligible turns now invoke Primary once, validate `intake_protection_resolution` + `conflict_clarification_resolution`, then apply the existing clarify/persist lifecycle. `resolveConflictChoice` / `parseExplicitChoice` are deprecated with no production Adaptive Turn call sites.

## Commits

| Layer | SHA | Notes |
|-------|-----|-------|
| Production | `618949014dc55c7ad9c735dc7e57b33ad4ab0c1f` | Catalog prompt + conflict Primary ownership |
| Tests | `c743d9f1363dc9823fc595260834a50cf2f358f8` | FU1 suite + stub fields |
| Documentation | `ac606f9f9b5bf3f00cb0e7b52ac814ab984f4580` | Spec note + this receipt |

## Parent chain

`1006c243` → `61894901` (production) → `c743d9f1` (tests) → `ac606f9f` (docs) → SHA-fill / HEAD

## Changed files (production)

- `lib/poju/decision-intake/adaptive-turn.ts`
- `lib/poju/decision-intake/blueprint.ts`
- `lib/poju/decision-intake/conflict-clarification-primary.ts` (new)
- `lib/poju/decision-intake/conflict-clarification-turn.ts`
- `lib/poju/decision-intake/conflict-clarification.ts`
- `lib/poju/decision-intake/primary-qa-developer-prompt.ts`
- `lib/poju/decision-intake/primary-qa-model.ts`
- `lib/poju/decision-intake/topic-classify.ts`

## Changed files (tests)

- `scripts/test-di21-h-h5-r3-fu1-catalog-conflict-primary.ts` (new)
- `scripts/fixtures/test-answer-interpretation-hook.ts`
- H5-R1 / R2 / R3 stubs: `conflict_clarification_resolution: null`

## Changed files (docs)

- `docs/eastern-os/decision-intake-2.1/DI21-H-H5-R3-FU1-CATALOG-CONFLICT.md`
- `docs/eastern-os/decision-intake-2.1/DI21-H-H5-R3-FU1-DELIVERY-RECEIPT.md`

## Verification (executed this round)

| Check | Result |
|-------|--------|
| `scripts/test-di21-h-h5-r3-fu1-catalog-conflict-primary.ts` | 11 passed (exit 0) |
| H5-R3 intake/topic/clarification | 14 passed |
| H5-R1 + FU1–FU4 | 11 / 9 / 6 / 7 / 6 passed |
| H5-R2 | 19 passed |
| H4-R1 / H4-R2 | 47 / 37 passed |
| H2 / H2-R6 / H3-R1 / H3-R2 | 33 / 6 / 13 / 15 passed |
| Primary single-call | ok |
| `pnpm exec tsc --noEmit` | pass |
| `pnpm build` | pass |
| `git diff --check` | clean |
| `public/sw.js` | unchanged |

## Production call-site audit

| Symbol | Production Adaptive / scope call sites |
|--------|----------------------------------------|
| `resolveConflictChoice` | none |
| `parseExplicitChoice` | only inside deprecated `resolveConflictChoice` |
| `restatementChoice` | only inside deprecated `resolveConflictChoice` |
| `classifyIntakeInput` / `isGibberish` / `isUnusableNoise` | none outside deprecated classifier body |
| `isControlClarificationUncertain` | none |
| `classifyDecisionTopic` | none |
| `stakeholdersHint` | none |

**STOP** — awaiting independent review. H5-R4 not started.
