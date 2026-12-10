# DI21-H H5-R2-FU1 — Delivery Receipt

**Start HEAD:** `30abb5917b82f80419fddb7f0e5f7ab9684e68ce`  
**Branch:** `main` only  
**H5-R3 / H5-R4:** not started  
**H5-R1 `pending_control_resolution`:** unchanged

## Fix summary

1. **Strict `role_code` schema** in `parsePendingAnswerResolution()`:
   - Must be an explicit own property.
   - Value must be a non-empty string **or** exactly `null`.
   - Missing / number / object / array / `""` / whitespace → schema fail (no coerce to null).
   - `select_role` requires non-empty string; all other resolutions require exactly `null`.
   - Invalid structure → fail-closed (`primary_missing` / parse preference_error path): no `rejectPendingItem`, no unclear attempt, no DC write.

2. **Persist-failure idempotency:** clarification turn marker is applied only after a finalized outcome (including successful persist). Persist failure returns `input.original` **without** consuming `pending_answer_clarif:*`, so retry re-invokes Primary.

3. **Successful-bind replay:** after pending clears, the same clarification `source_turn_id` still short-circuits via the clarif idempotency key (no second ordinary Primary).

## Commits

| Layer | SHA |
|-------|-----|
| Production | `2e46dfc47616f2989cdcf0999243da3148b54e50` |
| Tests | `dfd3803a684d6935be51cb55e871cd90c72273f2` |
| Documentation | _(this commit)_ |

## Parent chain

`30abb591` → `2e46dfc4` (prod) → `dfd3803a` (tests) → docs (HEAD)

## Verification

| Check | Result |
|-------|--------|
| H5-R2 Pending Answer Primary | 19 passed, 0 failed |
| H5-R1 pending-control | 11 passed |
| H5-R1-FU4 | 6 passed |
| H4-R2 | 37 passed |
| H4-R1 | 47 passed |
| H2 / H2-R6 / H3-R1 / H3-R2 | 33 / 6 / 13 / 15 passed |
| Primary single-call | ok |
| `tsc --noEmit` | pass |
| `pnpm build` | pass |
| `git diff --check` | clean |
| `public/sw.js` | unchanged (`37c5141667e127bee1bc17ed424643f6d6791827`) |

## Deprecated parser call-site audit (`lib/`)

| Symbol | Definitions | Production call sites outside definition module |
|--------|-------------|--------------------------------------------------|
| `parseClarificationRoleChoice` | `pending-answer-resolution.ts` | **none** |
| `parseCertaintyChoice` | same | **none** |
| `parseConstraintConfirmChoice` | same | **none** |
| `parseDefinitionPatchChoice` | same | **none** |
| `isCannotDetermineSelection` | same | **none** |

Allowed non-production references: `scripts/fixtures/test-answer-interpretation-hook.ts`, `scripts/test-di21-h-h5-r2-pending-answer-primary.ts` (static audit).

## Proofs added

- Successful role bind → replay same clarification turn → no second Primary / no second persist / no version bump.
- Injected `pendingBindPersist` failure → pending recoverable, attempts unchanged, clarif marker absent → retry succeeds with second Primary.
- `cannot_determine` → only `status: unknown` + `verification_level: none` facts; no Constraint; sibling preserved.
- Malformed `role_code: 123` on refuse → no reject; missing `role_code` on explicit → no fact write.

**STOP** — awaiting independent review.
