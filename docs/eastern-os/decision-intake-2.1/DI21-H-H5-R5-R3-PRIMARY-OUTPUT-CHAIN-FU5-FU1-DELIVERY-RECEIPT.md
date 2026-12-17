# DI21-H H5-R5-R3 — Primary Output Chain FU5-FU1

| Field | Value |
|-------|-------|
| **Start HEAD / baseline** | `6d150a828ec70261f7ff3a45be01ea45658d1e79` |
| **Code SHA** | `ce7facc33923f812b89e085e9350e1cef923acb5` |
| **Final docs tip** | `4e4c8169eae919c9dae86ea1fb4d15188d49f179` |
| **Branch** | `main` (direct) |
| **Live / Luna / OpenRouter** | **0 requests** |
| **Deploy** | **not executed** |
| **UI** | **not modified** |
| **high / provider / routing** | **unchanged** |
| **`public/sw.js`** | **unchanged** |

**Status:** FU5-FU1 implementation + offline verification complete. **STOP — await independent review.** Do **not** declare FU5 PASS. Do **not** start UI.

---

## 1. Fixes

### A. Strict raw evidence-anchor validation
- New `parseStrictAlreadySufficientAnchorList()` — no filter / trim / truncate.
- `already_sufficient` validates the raw `evidence_anchors` (else `evidence_fact_ids`) before DIR association.
- Any non-string, empty, whitespace-padded, overlong member, non-array field, or length > 12 → degrade that Need to `insufficient_evidence`, clear anchors, emit diagnostic.
- Valid complete lists still pass unchanged through `validateAlreadySufficientAnchors`.

### B. Diagnostics on the real Primary path
- `PrimaryQaModelOutput.report_need_assessment_diagnostics` carries parser diagnostics.
- `applyPrimaryQaToUnderstandingState` → `storeReportNeedAssessment({ diagnostics })` persists them on `StoredReportNeedAssessment.diagnostics`.
- Internal only — not natural language / replies / formal questions / RealityFacts.
- Integration test FU5-FU1-B: parse → apply → Understanding store.

### C. Malformed rows fail-closed
- Non-object / array / null row → `report_need_assessment_malformed_row`
- Missing / empty / non-string `need_id` → specific fail-closed reasons
- Unknown SSOT `need_id` → `illegal_need_id` (unchanged)
- Absent assessment field (`null`/`undefined`) still → empty ok
- Natural + suggested-reply salvage retained at Primary parse boundary

### D. Authorization boundaries
- No changes to `needEligibleForImmediateAsk`, structural eligibility, ordinary ask auth, Path, send guard, formal-question exactness.

---

## 2. Changed files

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/report-need-primary-contract.ts` | Strict anchors; malformed fail-closed; store diagnostics |
| `lib/poju/decision-intake/primary-qa-model.ts` | Carry + persist diagnostics |
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | FU5-FU1-A/B/C |
| `docs/.../FU5-FU1-DELIVERY-RECEIPT.md` | This receipt |
| `docs/.../FU5-FU1-SOURCE-REVIEW.diff` | Full diff |

---

## 3. Verification (this run)

```text
node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts
→ Done: 46 passed, 0 failed  (exit 0)
  FU5-FU1-A/B/C included; sw.js sha unchanged

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-h-h5-r5-r3-primary-owned-investigation-path-offline.ts
→ 28 passed, 0 failed  (exit 0)

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-h-h2-report-need-contract.ts
→ 33 passed, 0 failed  (exit 0)

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-p1-natural-response-salvage-ui.ts
→ 13 passed, 0 failed  (exit 0)

pnpm exec tsc --noEmit -p tsconfig.json
→ exit 0

git diff --check (FU5-FU1 paths)
→ clean (CRLF warnings only)
```

---

## 4. Unresolved

1. UI phase still blocked pending FU5 independent re-review PASS.
2. No Live / real model verification.
3. Do not claim FU5 PASS from this follow-up alone.

**STOP.**
