# DI21-H H2-R6 Implementation Notes

**Stage:** H2-R6 — Complete Session Path Equality Assertions. **Stop after H2-R6. Do not enter H3/H4.**

## Start HEAD

`9d4dbaa0eedbb35e956b035888157d06c27cf70e`

## What changed

### Test-only (no production logic)

`scripts/test-di21-h-h2-r3-final-ask-path.ts`:

- `assertRejectClearedPath()` now requires Session `investigation_path` to exist (no `?.` silent pass) and asserts full selected-pair + identity equality with returned Path:
  - `selected_candidate_id` / `selected_need_id` both null on Session
  - `current_focus`, `context_id`, `context_version`, `blueprint_version`, `report_information_needs_version` match returned Path
- F scenario asserts the same returned ↔ Session selected-pair + identity equality
- D success keeps candidate→need mapping; also requires Session Path existence + identity match

### Unchanged (hard)

- `adaptive-turn.ts` / `question-generation.ts` production logic
- formal ask authorization, Need eligibility, Path clear helpers
- Primary / PFA call structure; no third LLM
- models / provider / routing / timeout / token / fallback
- no DB migration; `public/sw.js` unmodified
- H3/H4 not started

## SHAs

| Item | SHA |
| --- | --- |
| Start HEAD | `9d4dbaa0eedbb35e956b035888157d06c27cf70e` |
| Implementation | _none — test-only round; production files unmodified_ |
| Test | `bacc469bd10d5727e4c763c2b60b2250829edea9` |
| Docs / Final Tip | `0d7050149ff6ba4aaa194b174055df5d1ae9906e` |
