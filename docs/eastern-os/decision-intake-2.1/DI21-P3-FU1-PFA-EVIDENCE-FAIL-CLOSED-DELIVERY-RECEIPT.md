# DI21 P3-FU1 — PFA Evidence Terminology Fail-Closed Gate · Delivery Receipt

| Item | Value |
|---|---|
| P3-FU1 baseline | `1a6277dcbb96a38acd085d0f32fe3ede44807ed7` |
| Implementation commit | `730bf7ac4b489d7a0f0fb9aa161325b3cccafef9` |
| Final origin/main | see chat tip after any receipt-annotate commit; implementation SHA above is the FU1 code tip |
| Live Model | NOT RUN |
| Provider calls | NOT RUN |
| Deployment | NOT RUN |
| P4 | NOT STARTED |
| P3 final PASS | NOT DECLARED (offline code closure only; awaiting independent re-review) |

## Finding addressed

PFA reused DI2 `encodeAndPolishDeliveryEvidence()` but lacked DI2 `polishBasis()` post-mark fail-closed checks for unresolved `⟦w:⟧` / `⟦词:⟧` slots and residual unmarked traditional source terms.

## Changed files

- `lib/poju/decision-intake/qa-personal-feature-analysis.ts`
- `scripts/test-di21-c-personal-feature-analysis.ts`
- `scripts/test-di21-g-pfa-evidence-terms.ts`
- `scripts/test-di21-live-failure-repair-offline.ts` (Result-type adaptation)
- `docs/eastern-os/decision-intake-2.1/DI21-P3-FU1-PFA-EVIDENCE-FAIL-CLOSED-DELIVERY-RECEIPT.md`

## Code changes

- Added `validateMarkedPfaBasisText()` using `listUnresolvedWordSlots`, `maskMarkersForAudit`, `bareMingliWordInPlain` (DI2 polishBasis parity).
- `markQaPersonalFeatureBasisText()` now returns `{ ok, marked } | { ok: false, reason }` and runs the gate after each polished paragraph.
- `generateQaPersonalFeatureAnalysis` on gate fail → `status: "failed"`, clear reason, empty `basis_text_marked`, raw `basis_text` preserved, no DC/Understanding/Blueprint mutation.
- No second model call; no prompt change; no global encoder / Glossary / eight-page report changes.

## Test results (actual)

| Command | Result |
|---|---|
| `pnpm exec tsx scripts/test-di21-c-personal-feature-analysis.ts` | 11 passed, 0 failed |
| `node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-g-pfa-evidence-terms.ts` | 28 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-live-failure-repair-offline.ts` | 21 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-p2-primary-pfa-prompt-separation.ts` | 24 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-g-core-persona.ts` | 16 passed, 0 failed |
| `pnpm exec tsc --noEmit` | exit 0 |
| `pnpm run build` | exit 0 |
| `git diff --check` (FU1 files) | clean |

## Confirmations

- Successful soft-display path unchanged (POJU SSOT `termOf`).
- Unresolved word slots and residual bare traditional terms fail closed.
- Raw `basis_text` not overwritten by marking/validation.
- Failure does not mutate Primary/session decision-authority state.
- Exactly one PFA model invoke on both success and fail-closed paths (mock).
- `public/sw.js` SHA: `37c5141667e127bee1bc17ed424643f6d6791827`
- Offline code closure ≠ Live Model verification.
- STOP after P3-FU1; P4 not started; P3 final PASS not self-declared.
