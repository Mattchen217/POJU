# DI21-H H2-R1 Implementation Notes

**Task:** Independent-review repairs for H2 derived assessment persistence, coverage wiring, path/prefs consistency, provenance, SSOT projection, and evidence anchors.  
**Not H3/H4.**

| Item | SHA |
| --- | --- |
| Start HEAD | `72d98ba6b9b6f81b64f87db6554b44e2a43b77c2` |
| Implementation | `d0e965692372f2887d7e515bc002d84b769e9f22` |
| Test | `234ac244e19169ddea47bb015436935e9d9a7daf` |
| Docs | `8a29c6dc7a6269c80b5ed7a9050969df9f714e66` |
| Final Tip | `975a17e3e5d913d292038ff567c54a9fa1c36582` |

## Repairs

1. **Persistence / invalidation** — `buildUnderstandingState` carries `report_need_assessment` / `investigation_path` via `carryForwardDerivedJudgments` only when `context_id`, `context_version`, `blueprint_version`, and `REPORT_INFORMATION_NEEDS_VERSION` match.
2. **Report Coverage** — `resolveReportNeed` / `computeReportSectionCoverage` accept version-valid assessment; overlay applies only to `model_judged` (`not_relevant` → `not_applicable`, validated `already_sufficient` → `satisfied`). Never writes RealityFacts; never creates blocking for `never_block`.
3. **Path ↔ prefs consistency** — explicit null path forbids preferences; selected path must match first preference; assessment `not_relevant` / `already_sufficient` / `relevant_later` cannot be selected for ask; post-DC fallback syncs stored path to the actual candidate/need or clears ask.
4. **Provenance** — untagged legacy → `legacy_unknown`; matrix welcome before generic welcome; PFA is sidecar (preserve natural/formal provenance + content).
5. **SSOT projection** — `collection_cluster` + complete intended field set.
6. **Evidence anchors** — `already_sufficient` requires existing DC facts related to the need’s DIRs.

## Boundaries unchanged

Primary×1 ∥ PFA×1 · no third LLM · no `personal_profile`/PFA body in Primary · INPUT/OUTPUT 8 · layer hard filters · no topic/Blueprint rebuild · no `public/sw.js` · no migration · no provider/model/token changes.
