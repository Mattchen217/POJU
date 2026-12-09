# DI21-H H2 Implementation Notes

**Task:** USER Contract + Model-Directed Report Need Assessment  
**Scope:** H2 only — not H3 (layer soft-open / 8-cap) and not H4 (topic / Blueprint rebuild).

| Item | SHA |
| --- | --- |
| Start HEAD | `15d6b16e1dec7d51e0bcc671f673f2c1e048e77f` |
| Implementation | `b8d8728858aa1997b16277611efbb9e31dc595fd` |
| Test | `2931e2774bc47733b5ccda54309fe52a771c0f72` |
| Docs | `f99de3f887615b09b5265c1fefc217a3ee43b84f` |
| Final Tip | **see delivery receipt Git HEAD** (not self-embedded) |

## What H2 shipped

1. **Full Report Information Needs in Primary USER** via `projectReportInformationNeedsForPrimary` (`report-need-primary-contract.ts`), sourced only from `report-information-needs.v1.ts` (no second SSOT).
2. **Legal candidate ↔ need mapping** retained on Primary projection (`need_ids`, `dir_ids`, `ddr_ids`, `fact_role_codes`, report pages/sections, evidence / sufficient_when).
3. **Primary JSON** adds `report_need_assessment` + `investigation_path`; stored on `UnderstandingState` as derived judgments (versioned; not RealityFacts).
4. **`can_ask` ≠ `must_ask`**: `computeMustAsk` requires code-confirmed blocking obligation (or open conflict) intersecting legal dirs. Empty prefs only fail when `must_ask`. Code Gate must not authorize leftover plans when `!must_ask`.
5. **Conversation provenance** stamped at message creation; Primary history projects `provenance`; PFA display mirrors omit body (`pfa_display_only`).
6. **Primary prompt** (`primary-qa-developer-prompt.ts`) updated for Report Needs / assessment / path / can_ask·must_ask / provenance. Still one Primary + parallel PFA.

## USER JSON delta (summary)

**Added**

- `report_information_needs` — full SSOT needs + DC sufficiency summary + `code_applicability_active` / `user_ask_eligible`
- `investigation_selection_bound_to_legal_candidates: true` — model may see all needs but may only select current legal candidates
- `turn_control.must_ask` (distinct from `can_ask`)
- `conversation_history[].provenance`
- legal candidate fields: `need_ids`, `fact_role_codes`, `report_page_ids`, `report_section_ids`, …

**Unchanged (H3)**

- INPUT legal candidate cap = 8
- OUTPUT preferences `.slice(0, 8)`
- `candidateAllowedForIntakeLayer` hard filters
- Topic regex / Blueprint rebuild
- Primary∥PFA call counts, Provider/High/tokens/fallback

## Report Need Assessment (output)

Statuses: `relevant_now | relevant_later | conditional | not_relevant | already_sufficient | insufficient_evidence`

Rules enforced in parser: SSOT need ids only; no duplicate; `always` cannot be `not_relevant`; `conditional` requires condition; `not_relevant` does **not** write RealityFacts / `not_applicable`.

## Investigation Path (output)

Requires paired `selected_need_id` + `selected_candidate_id` with real candidate→need map, or both null (no formal ask). Deferred / not_relevant / sufficient / insufficient lists are derived-state only.

## Storage boundary

`UnderstandingState.report_need_assessment` / `investigation_path` carry SSOT version + context/blueprint versions + `assessed_at`. Stale when context identity diverges. Never overlays RealityFacts / Constraints / Conflicts / DIR fact state.

## Privacy

- Primary USER still strips `personal_profile`
- PFA body stays local IndexedDB / SSE artifact; meta mirror is UI-only; history projection blanks PFA content
- `public/sw.js` untouched
- No DB migration

## Tests

`scripts/test-di21-h-h2-report-need-contract.ts` — A–H contract coverage  
Regression: DI21-G primary-reply-decouple, primary-qa-single-call, R2, R3, R4/R5 audit semantics

## Explicitly deferred

- H3: intake-layer soft-open, expand INPUT/OUTPUT caps, review `protectOpenBlocking` / catalog fallback
- H4: topic semantic recognition / Blueprint rebuild
