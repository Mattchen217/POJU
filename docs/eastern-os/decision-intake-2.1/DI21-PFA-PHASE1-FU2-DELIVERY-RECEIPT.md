# PFA Phase-1-FU2 — Semantic conflict fail-closed & provenance precision

**Status:** Implementation complete — awaiting independent re-review. Do **not** treat as Phase-1 PASS until reviewed.

## SHAs

| | |
|---|---|
| Start HEAD | `575a08678e48c007f552fc1de647d7bf6207e86e` |
| Code SHA | `9da26b833dba03e467a0f3ac84ada53756a774c1` |
| Final HEAD | `89a48ce753ed2a5b3b6488c66cafa2915cf2d269` (code `9da26b83`; tip includes annotate) |
| `public/sw.js` before | `37c5141667e127bee1bc17ed424643f6d6791827` |
| `public/sw.js` after | `37c5141667e127bee1bc17ed424643f6d6791827` (restored post-build; unchanged) |

## Files changed

- `lib/calculations/pattern-authority.ts` — **new** pure `resolveProfilePatternSelection` / `isGenericDiagnosisPattern`
- `lib/calculations/build-profile-structured.ts` — uses shared pattern-authority pure fn; concept provenance paths
- `lib/calculations/index.ts` — export pattern-authority helpers
- `lib/poju/decision-intake/pfa-semantic-projection.ts` — yong/xi/ji conflict fail-closed; role `unresolved` / `unresolved_reason`; precise pattern/da_yun/pillar sources
- `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts` — forbid unresolved `ziwei_closed_set` as evidence basis
- `scripts/test-di21-c-personal-feature-analysis.ts` — FU2 conflict / provenance / pattern-authority / ziwei tests
- `scripts/test-di21-g-pfa-evidence-terms.ts` — concepts.* paths + ziwei prompt assertions
- `scripts/test-di21-live-failure-repair-offline.ts` — concepts.* paths
- this receipt

## 1. Yong / Xi / Ji conflict fail-closed

| Case | Behavior |
|---|---|
| Enrichment + fallback both present and **agree** | Use enrichment authority; register role + element in manifest |
| Enrichment + fallback both present and **disagree** | Mark role binding `unresolved` + reason (`yong_element_conflict` / `xi_element_conflict` / `ji_element_conflict`); **do not** register disputed role or disputed element via those sources; keep both real source fields in unresolved diagnostics |
| Only one side present | Use that side; **no** false conflict |
| Role unresolved | Model cannot cite the role term (absent from `allowed_term_manifest`) |

`PfaSemanticRoleBinding` now carries `unresolved` + optional `unresolved_reason` so availability is role-local, not only global unresolved list.

## 2. Provenance path precision

| Surface | Change |
|---|---|
| Pattern concepts | Allowed sources: `structured.pattern_structure.concepts[.i]` — **not** whole `pattern_structure` object / `source_fields` metadata / `id` |
| Da yun stem / branch / element | **Only** `structured.da_yun.{i}.ganzhi` |
| Decade period term | May use `structured.da_yun` + `start_age` / `start_year` |
| Pillars / hidden stems | Leaf (or indexed array) fields; no ancestor-only parent objects for stem/branch terms |
| Validation | Exact or child-of-registered-parent retained; mixed legal+illegal → reject whole output |

## 3. Ziwei protocol

- Projection still: `status: closed_set_only`, `unresolved: true`, no text-scan terms.
- Prompt hard ban: when closed_set_only + unresolved, **must not** use `ziwei_closed_set` as available evidence basis; must not invent ziwei term_ids; must not put ziwei paths in root `source_fields`.
- Eight-character mapped terms remain usable.

## 4. Pattern authority production coverage

Tests call **`resolveProfilePatternSelection`** (same fn `buildProfileStructured` uses):

1. Empty diagnosis + heuristic → heuristic + structure  
2. Generic diagnosis + heuristic → heuristic + structure  
3. Non-generic diagnosis ≠ heuristic → diagnosis, no structure  
4. Diagnosis text === heuristic.han → diagnosis + structure  
5. Empty diagnosis, no heuristic → `fallback_default`, no structure  
6. Generic diagnosis, no heuristic → diagnosis prose, no structure  
7. Authorities `heuristic` / `diagnosis` / `fallback_default` distinguished  
8. `pattern` / `pattern_authority` / `pattern_structure` stay consistent by construction of the pure fn

## 5. Offline / gate results (implementer-run)

| Check | Result |
|---|---|
| `test-di21-c-personal-feature-analysis.ts` | **24** passed |
| `node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-g-pfa-evidence-terms.ts` | **9** passed |
| `test-di21-live-failure-repair-offline.ts` | **21** passed |
| `tsc --noEmit` | clean |
| `pnpm run build` | clean (sw.js regenerated then restored) |
| `git diff --check` (FU2 files) | clean |
| Live Model / Provider / Deploy | **not run** |

## Explicitly NOT done

Primary ask auth / 三选一 · Prompt independence · USER token · Live Model · Provider · Deploy · Phase-1 PASS declaration · Primary output-link repair

## STOP

Await independent re-review. Do not declare PFA Phase-1 PASS; do not start Primary output-link work from this receipt.
