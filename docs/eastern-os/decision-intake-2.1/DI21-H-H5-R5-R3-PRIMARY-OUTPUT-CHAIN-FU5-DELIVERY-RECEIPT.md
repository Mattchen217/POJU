# DI21-H H5-R5-R3 — Primary Output Chain FU5

| Field | Value |
|-------|-------|
| **Start HEAD / baseline** | `f3cad0fb510800e5727c82526221b31aeb13fdb7` |
| **Code SHA** | `bb17f219a3ec5d5f6f3bf2a7cf452fa9154f7de5` |
| **Final docs tip** | `00ead17ab4a2a49cc92dcd75976c2d2e2ef77f01` |
| **Branch** | `main` (direct) |
| **Live / Luna / OpenRouter** | **0 requests** |
| **Deploy** | **not executed** |
| **UI** | **not modified** |
| **high / provider / routing** | **unchanged** |
| **`public/sw.js`** | **unchanged** |

**Status:** FU5 implementation + offline verification complete. **STOP — await independent review.** Do **not** declare Primary Output Chain PASS. Do **not** start UI work.

---

## 1. Objective

An invalid assessment for one Report Information Need must not fail the entire Primary parse when the rest of the Primary output is valid.

---

## 2. Changed files

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/report-need-primary-contract.ts` | Local fault isolation in `parseReportNeedAssessment` |
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | FU5-A…H + top-level fail-closed |
| `scripts/test-di21-h-h2-report-need-contract.ts` | Align item-level expectations with FU5 |
| `scripts/test-di21-p1-natural-response-salvage-ui.ts` | Unrelated evidence → local degrade (no whole-parse fail) |
| `docs/.../DI21-H-H5-R5-R3-PRIMARY-OUTPUT-CHAIN-FU5-DELIVERY-RECEIPT.md` | This receipt |
| `docs/.../DI21-H-H5-R5-R3-PRIMARY-OUTPUT-CHAIN-FU5-SOURCE-REVIEW.diff` | Full diff |

---

## 3. Behavior

### Fail-closed (unchanged)
- `report_need_assessment` not an array
- `need_id` not in SSOT (`illegal_need_id`)

### Localized degrade → `insufficient_evidence`
- `already_sufficient_missing_evidence`
- `unrelated_evidence_anchor`
- `unknown_evidence_anchor`
- `already_sufficient_not_dc_dir_need`
- other invalid already_sufficient anchor conditions
- illegal assessment status
- `cannot_override_always`
- `conditional_missing_condition`
- duplicate rows for one Need (neither row stays authoritative)

Rules for degrade:
- Clear invalid `evidence_anchors`
- Preserve `need_id` + safe `rationale`
- Record `diagnostics[{ need_id, reason }]`
- **Never** retain `already_sufficient` after evidence validation failed
- Do not invent authorized Needs or promote false sufficiency

Formal question authorization / Path / DIR / Blueprint / readiness / send guard: **unchanged**.

---

## 4. Verification commands and results

```text
node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts
→ Done: 43 passed, 0 failed  (exit 0)
  includes FU5-A…H + top-level not-array fail-closed
  public/sw.js sha unchanged

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-h-h5-r5-r3-primary-owned-investigation-path-offline.ts
→ 28 passed, 0 failed  (exit 0)

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-h-h2-report-need-contract.ts
→ 33 passed, 0 failed  (exit 0)

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-p1-natural-response-salvage-ui.ts
→ 13 passed, 0 failed  (exit 0)

pnpm exec tsc --noEmit -p tsconfig.json
→ exit 0

git diff --check (FU5 paths)
→ clean (CRLF warnings only)
```

---

## 5. Unresolved / out of scope

1. UI Current focus / Need grouping / formal-question display — **not started** (next after FU5 review).
2. Live / real Primary model behavior — deferred.
3. Do not claim Primary output-chain PASS from this FU alone.

**STOP.**
