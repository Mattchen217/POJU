# PFA Phase-1-FU3 — Dual-source completeness, index provenance, Prompt alignment

**Status:** Implementation complete — awaiting independent re-review. Do **not** treat as Phase-1 PASS until reviewed.

## SHAs

| | |
|---|---|
| Start HEAD | `ce36ee8e555e03b369f69c821c460e05eeeb5d30` |
| Code SHA | 9e40b64f2c460e0316550e1875b102a11d2c058e |
| Final HEAD | `75326b23af54a12597316a86e84c46f476785ca9` (code `9e40b64f`; tip includes annotate) |
| `public/sw.js` before | `37c5141667e127bee1bc17ed424643f6d6791827` |
| `public/sw.js` after | `37c5141667e127bee1bc17ed424643f6d6791827` (restored post-build; unchanged) |

## Files changed

- `lib/poju/decision-intake/pfa-semantic-projection.ts` — dual-source complete mapping; index-only array provenance; decade timing-only
- `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts` — enrichment index examples + manifest-first source rule
- `scripts/test-di21-c-personal-feature-analysis.ts` — FU3 dual-source + index validator negatives
- `scripts/test-di21-g-pfa-evidence-terms.ts` — index paths + prompt assertions
- this receipt

## 1. Dual-source completeness (yong / xi / ji)

| Rule | Behavior |
|---|---|
| Empty / whitespace only | “no side” — no false conflict |
| Non-empty unmapped | Incomplete — **not** silently dropped from set compare |
| Both sides present | All non-empty values must map; normalized sets must equal; else whole role `unresolved` |
| One side only | Use that side; any unmapped non-empty → whole role `unresolved` (no partial register) |
| Unresolved | Role term + disputed element paths **not** added to `allowed_term_manifest` |

Reasons: `*_element_conflict` | `*_element_incomplete_mapping` | `*_element_unmapped`.

### Key negative cases (expected reject / unresolved)

| Case | Expected |
|---|---|
| `elements_han[0]=水`, `yong_shen=unknown-value` | `yong_element_incomplete_mapping`; no `yong_shen` in manifest; water not via yong sources |
| enrich nonsense + fallback water | yong unresolved; no role in manifest |
| enrich xi `木` + fallback `wood,unknown-value` | `xi_element_incomplete_mapping`; no `favorable_element` |
| enrich ji `火,???` only | `ji_element_unmapped`; no `unfavorable_element` |
| both mapped disagree | `*_element_conflict`; no role/elements from those sources |
| both empty | yong binding `null` |

## 2. Index-precise provenance

| Term class | Manifest source (example) | Rejected |
|---|---|---|
| Pattern concept i | `structured.pattern_structure.concepts.i` | parent `concepts`, sibling `concepts.j` |
| Hidden stem i | `…hidden_stems.i` | parent `hidden_stems`, sibling `.j` |
| Yong (enrich) | `…elements_han.0` | `elements_han.1` (xi slot), parent array |
| Xi (enrich) | `…elements_han.i` (i≥1) | `elements_han.0`, parent array |
| Xi (fallback) | `structured.xi_shen.i` | parent `xi_shen` |
| Ji | `…ji_elements_han.i` / `structured.ji_shen.i` | parent arrays / siblings |
| Decade | `da_yun.i.start_age` / `start_year` only | parent `da_yun`, `.ganzhi` |
| Shen sha i | `…shen_sha.i` | parent `shen_sha` |

`isSourceFieldAllowedForTerm` child-of-parent kept; granularity fixed at registration.

### Key validator negatives

| Input | Result |
|---|---|
| `class_cai_xing` ← `concepts.1` | `term_source_not_allowed` |
| `class_cai_xing` ← `concepts` | reject |
| `yong_shen` ← `elements_han.1` | reject |
| `favorable_element` ← `elements_han.0` | reject |
| `stem_jia` ← `month.hidden_stems.1` | reject |
| `stem_jia` ← `month.hidden_stems.0` | accept |
| `decade` ← `da_yun.0.ganzhi` | reject |
| `decade` ← `da_yun.0.start_age` | accept |

## 3. Prompt source alignment

- Example uses `…elements_han.0` (matches enrichment authority path).
- Explicit: pick `source_fields` from **this term’s** manifest entries; do not copy fixed examples; raw field existence ≠ allowed.
- Fallback `structured.yong_shen` only when that path is in the turn’s manifest.
- No parent-array / sibling-index examples.

## 4. Offline / gate results (implementer-run)

| Check | Result |
|---|---|
| `test-di21-c-personal-feature-analysis.ts` | **26** passed |
| G (css stub) | **9** passed |
| `test-di21-live-failure-repair-offline.ts` | **21** passed |
| `tsc --noEmit` | clean |
| `pnpm run build` | clean (sw.js restored) |
| `git diff --check` (FU3 files) | clean |
| Live Model / Provider / Deploy | **not run** |

## Explicitly NOT done

Primary ask auth / 三选一 · Prompt independence · USER token · Live Model · Provider · Deploy · Phase-1 PASS declaration · Primary output-link repair

## STOP

Await independent re-review. Do not declare PFA Phase-1 PASS; do not start Primary output-link work.
