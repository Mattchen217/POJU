# PFA Phase-1-FU1 — Semantic consistency & provenance delivery receipt

**Status:** Implementation complete — awaiting independent re-review. Do **not** treat as PASS until reviewed.

## SHAs

| | |
|---|---|
| Start HEAD | `3bd0a779b49fea650f9c98e279c31ea937981944` |
| Code SHA | `84733962895fc89ac3a518c69671c64ebcd1ecb0` |
| Final HEAD | `c4ae8eeb5a46a21f07bfa621b2612a1322546dd6` (code `84733962`; tip includes annotate) |
| `public/sw.js` | `37c5141667e127bee1bc17ed424643f6d6791827` (unchanged) |

## Files changed

- `lib/calculations/build-profile-structured.ts` — pattern authority + structure only when heuristic (or exact han match)
- `lib/poju/decision-intake/pfa-semantic-projection.ts` — SSOT-only stem/branch/ten-god; exact element parse; actual role sources; pillar/hidden/season elements; ziwei honesty; pattern unresolved integrity
- `lib/poju/decision-intake/qa-personal-feature-analysis.ts` — strict per-field provenance; root source_fields ≡ term union
- `lib/poju/decision-intake/understanding-user-context-projector.ts` — pass `ziwei_closed_set` into projection
- `lib/poju/decision-intake/index.ts` — export FU1 helpers
- `scripts/test-di21-c-personal-feature-analysis.ts`
- `scripts/test-di21-g-pfa-evidence-terms.ts`
- `scripts/test-di21-live-failure-repair-offline.ts`
- this receipt

## 1. Pattern consistency

- Added `pattern_authority`: `heuristic` | `diagnosis` | `fallback_default`.
- `pattern_structure` attached **only** when authority is heuristic, or diagnosis text **exactly equals** heuristic `han`.
- Non-generic diagnosis → no conflicting heuristic structure; projection marks `pattern_diagnosis_without_structure`.
- Projection **no longer re-infers** heuristic when structure is absent.

## 2. Provenance validation

- Every term `source_fields` entry must pass `isSourceFieldAllowedForTerm` (exact or child of registered parent; **never** ancestor-only).
- Every field must exist on the local chart.
- Mixed legal + unrelated fields → reject entire output.
- Root `source_fields` must **exactly equal** the validated term-segment provenance set.
- Role/yong/xi/ji manifest sources record the **actual** authority path (enrichment vs fallback), not merged alternatives; conflicts → unresolved.

## 3. SSOT mapping de-duplication

- Removed `STEM_TO_SLUG` / `BRANCH_TO_SLUG` / `TEN_GOD_TRAD_TO_SLUG`.
- Stems/branches/ten-gods resolve via `pojuTermByTraditional` + `getStemInfo` / `getBranchInfo`.
- `elementSlugExact` — exact Han/EN keys only; no last-char guess.
- Removed `void HEAVENLY_STEMS` / unused table imports.

## 4. Five-element coverage

- Day master element from structured day stem.
- Each pillar: stem element + branch element.
- Hidden stems: stem + element.
- Da yun: stem/branch elements.
- `season_element` from `yongshen_analysis.season_element`.

## 5. Ziwei

- Raw `ziwei_closed_set` retained.
- Semantic: `status: closed_set_only`, `unresolved: true`, reason `ziwei_closed_set_without_structured_fields`.
- **No** string-scan term IDs; **not** claimed as structured projection complete.

## 6. basis_segments main path intact

- Still no `encodeAndPolishDeliveryEvidence` / `markCaiGuan…` in generate path.
- Legacy free-text `basis_text` still rejected.
- Wuxing five-language official names unchanged.

## Offline results (implementer-run)

| Check | Result |
|---|---|
| `test-di21-c-personal-feature-analysis.ts` | 18 passed |
| `test-di21-g-pfa-evidence-terms.ts` | 9 passed |
| `test-di21-live-failure-repair-offline.ts` | 21 passed |
| `tsc --noEmit` | clean |
| `pnpm run build` | clean |
| `git diff --check` (FU1 files) | clean |
| Live Model / Provider / Deploy | **not run** |

## Explicitly NOT done

Primary ask auth / 三选一 · Prompt independence · USER token · Live Model · Provider · Deploy · Phase-1 PASS declaration

## STOP

Await independent re-review before Primary output-link work.
