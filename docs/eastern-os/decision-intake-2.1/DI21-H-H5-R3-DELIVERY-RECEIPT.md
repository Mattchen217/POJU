# DI21-H H5-R3 — Delivery Receipt

**Start HEAD:** `ea74664e5e89f0eaa6e0f7fcae835836e516ddd5`  
**Branch:** `main` only (no worktrees / no feature branches)  
**H5-R4:** not started  
**Browser / Luna E2E:** not run this round (structured Primary hooks only)

## Commits

| Layer | SHA | Notes |
|-------|-----|-------|
| Production | `38164c65979c548342cba7698cdc0db8a616080a` | Primary intake protection + Catalog initial/Goal Change topic + clarification wiring |
| Tests | `133a14eaa9297b8b03819a6c4a7f45ca5ac6c120` | H5-R3 suite + regression stub intake fields |
| Documentation | `55fdcbf32c40775f20d209d339ecf60c3d3adbe7` | Spec + this receipt |
| Receipt SHA fill | `dfbeb64116ccdcb6c8b633995050f54e2453b0c5` | Fill commit SHAs in receipt |

## Parent chain

`ea74664e` → `38164c65` (prod) → `133a14ea` (tests) → `55fdcbf3` (docs) → `dfbeb641` (receipt SHA fill / HEAD)

## Changed files (production)

- `lib/poju/decision-intake/intake-protection-primary.ts` (new)
- `lib/poju/decision-intake/adaptive-turn.ts`
- `lib/poju/decision-intake/answer-interpretation.ts`
- `lib/poju/decision-intake/blueprint.ts`
- `lib/poju/decision-intake/fresh-session-bootstrap.ts`
- `lib/poju/decision-intake/goal-change-blueprint-update.ts`
- `lib/poju/decision-intake/index.ts`
- `lib/poju/decision-intake/intake-protection.ts`
- `lib/poju/decision-intake/pending-control-resolution.ts`
- `lib/poju/decision-intake/pending-intake-control.ts`
- `lib/poju/decision-intake/primary-qa-developer-prompt.ts`
- `lib/poju/decision-intake/primary-qa-model.ts`
- `lib/poju/decision-intake/topic-classify.ts`
- `lib/poju/decision-intake/topic-hypothesis.ts`
- `lib/poju/decision-intake/topic-reassessment-blueprint-update.ts`
- `lib/poju/qa-gpt-luna/wait-copy-select.ts`

## Verification

| Check | Result |
|-------|--------|
| `scripts/test-di21-h-h5-r3-intake-topic-clarification.ts` | 14 passed, 0 failed |
| H5-R1 pending-control primary | 11 passed |
| H5-R1-FU1 pending-control closure | 9 passed |
| H5-R1-FU2 revision replay | 6 passed |
| H5-R1-FU3 proposal provenance | 7 passed |
| H5-R1-FU4 topic initial provenance | 6 passed |
| H5-R2 pending-answer primary | 19 passed |
| Feature landing (incl. A14 Primary protection) | 22 passed |
| H4-R2 topic reassessment blueprint | 37 passed |
| H4-R1 topic semantic recognition | 47 passed |
| H2 report need contract | 33 passed |
| H2-R6 final ask path | 6 passed |
| H3-R1 layer soft-open | 13 passed |
| H3-R2 candidate completeness | 15 passed |
| Primary single-call | ok |
| `pnpm exec tsc --noEmit` | pass |
| `pnpm build` | pass |
| `git diff --check` | clean (CRLF warnings only) |
| `public/sw.js` | unchanged |

## Repository-wide deprecated classifier call-site audit

| Symbol | Definition | Deprecated | Production call sites |
|--------|------------|------------|------------------------|
| `classifyIntakeInput` | `intake-protection.ts` | yes | none (wait-copy removed) |
| `isGibberish` | `intake-protection.ts` | yes (via classify) | none outside deprecated classifier body |
| `isUnusableNoise` | `intake-protection.ts` | yes (via classify) | none outside deprecated classifier body |
| `isControlClarificationUncertain` | `pending-intake-control.ts` | yes | none |
| `classifyDecisionTopic` | `topic-classify.ts` | yes | none in adaptive-turn / bootstrap / blueprint |
| `stakeholdersHint` | `blueprint.ts` | yes | none in scope builders |

Deterministic code continues to own empty input, `__INTAKE_CONTINUE__`, lockout timers, Catalog lookup, and persistence.

## Proof highlights

1. **One Primary call per eligible turn** — H5-R3 suite asserts `calls === 1` across ordinary / pending answer / clarification / Goal Change / bootstrap; lockout / continue-token / terminated paths do not invoke Primary.
2. **Initial topic = Primary + Catalog** — `bootstrapFreshSessionMainLoop` + `initial_topic_codes` / `topicScopeFromValidatedHypothesis`; no `classifyDecisionTopic` on production paths.
3. **Goal Change** — same confirming Primary call’s `topic_hypothesis` feeds `applyConfirmedGoalChange({ initial_topic_codes })`; low confidence → core-only.
4. **H5-R1 / H5-R2 contracts intact** — separate fields; clarification does not use `pending_control_resolution` authority; pending answer regressions green.
5. **`public/sw.js` unchanged**; **H5-R4 not started**.

## Scope confirmation

- Initial topic may seed formal scope without a separate user confirm.
- Later Topic Reassessment still requires H5-R1 explicit confirmation; Primary per-turn topic analysis must not silently rewrite Blueprint.
- No second LLM / provider routing changes / park-and-resume.

**STOP** — awaiting independent review.
