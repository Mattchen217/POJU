# DI21 P3 — PFA Basis Terminology Pipeline Alignment · Delivery Receipt

| Item | Value |
|---|---|
| P3 baseline | `6988a309060ad6783a8f50cbcb3e6d52d5dcc332` |
| Implementation commit | `03a75abb` |
| Final origin/main | `4cad44a6` (receipt annotate tip; see chat for any later annotate) |
| Live Model | NOT RUN |
| Provider calls | NOT RUN |
| Deployment | NOT RUN |
| P4 | NOT STARTED |

## Changed files

- `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts`
- `lib/poju/decision-intake/qa-personal-feature-analysis.ts`
- `scripts/test-di21-c-personal-feature-analysis.ts`
- `scripts/test-di21-g-pfa-evidence-terms.ts`
- `docs/eastern-os/decision-intake-2.1/DI21-P3-PFA-BASIS-TERMINOLOGY-PIPELINE-DELIVERY-RECEIPT.md`

## Prompt changes

`basis_text` now **requires** retaining code-recognizable traditional source terms for deterministic marking (aligned with DI2 eight-page `basis` contract). Model must:

- write natural target-language connective prose;
- keep traditional source surfaces for structures actually used;
- not emit POJU custom labels or `⟦t:⟧` / `⟦w:⟧` markers;
- not paraphrase every source term into generic vernacular.

`plain_analysis` vernacular contract unchanged. No third soft-rewrite LLM.

## Mark / pipeline changes

`markQaPersonalFeatureBasisText()` now:

1. PFA-only `markCaiGuanCoPresenceCompositional`
2. Paragraph-preserving wrap around DI2 `encodeAndPolishDeliveryEvidence` (shared traditional → slug → SSOT soft)
3. PFA-only `markIsolatedStemBranchChars` for mixed-language bare stems
4. Idempotent `rewriteMarkersWithSsotSoft` for any post-pass markers

Raw `artifact.basis_text` remains untouched; `basis_text_marked` is for evidence UI.

## Render

Unchanged: `PersonalFeatureAnalysisCorner` → `RichReadingText layer="evidence"` → `termOf()` soft labels + SSOT gloss tooltips. No canonical-term display mode. No global Glossary / report pipeline edits.

## Test results (actual)

| Command | Result |
|---|---|
| `pnpm exec tsx scripts/test-di21-c-personal-feature-analysis.ts` | 10 passed, 0 failed |
| `node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-g-pfa-evidence-terms.ts` | 24 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-p2-primary-pfa-prompt-separation.ts` | 24 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-g-core-persona.ts` | 16 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-live-failure-repair-offline.ts` | 21 passed, 0 failed |
| `pnpm exec tsc --noEmit` | exit 0 |
| `pnpm run build` | exit 0 (warnings only; pre-existing) |
| `git diff --check` (P3 files) | clean |

## Confirmations

- Raw `basis_text` preserved in artifact (mock path test).
- Final displayed terms come from POJU SSOT `termOf` (soft), not traditional brand display.
- No Live Model / Provider calls.
- `public/sw.js` SHA restored/kept: `37c5141667e127bee1bc17ed424643f6d6791827`
- Eight-page report pipeline not modified.
- STOP after this delivery; P4 not started.
