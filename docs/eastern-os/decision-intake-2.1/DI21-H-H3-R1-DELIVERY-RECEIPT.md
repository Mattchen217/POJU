# DI21-H H3-R1 Delivery Receipt

**Stage:** H3-R1 complete — stop for independent review. **Do not start H3-R2 / H4. Do not claim full H3 done.**

## SHAs

| Item | Value |
| --- | --- |
| Start HEAD | `2a39ec6a213e730f92bf0f6c443a9c7604db42b2` |
| Implementation SHA | `30cec6a00f96b8207ca3bdd553ad4883cd54d6d0` |
| Test SHA | `297c51b3b1012a40f4adb2b80ff341ef031f4f73` |
| Docs SHA | _(this Docs Tip commit)_ |
| Final Tip | _(Docs Tip)_ |
| origin/main HEAD after tip-lock | _(tip-lock successor)_ |

## Parent chain

```
2a39ec6a (H2-R6 tip-lock / Start)
  └─ 30cec6a0 (Implementation — Layer soft-open)
       └─ 297c51b3 (Test — H3-R1 + H2 contract R3-C1 replace)
            └─ Docs / Final Tip
                 └─ tip-lock
```

## Changed files

| File | Purpose |
| --- | --- |
| `lib/poju/decision-intake/adaptive-turn.ts` | Remove 5 Layer hard filters; plan inject + INPUT 8; export legal builder |
| `lib/poju/decision-intake/index.ts` | Export `buildLegalCandidatesForUnderstanding` |
| `scripts/test-di21-h-h3-r1-layer-soft-open.ts` | Cross-layer / reject / fallback / INPUT 8 production-path tests |
| `scripts/test-di21-h-h2-report-need-contract.ts` | Replace R3-C1 `intake_layer_mismatch` with soft-open static proof |
| `docs/.../DI21-H-H3-R1-IMPLEMENTATION-NOTES.md` | Notes |
| `docs/.../DI21-H-H3-R1-DELIVERY-RECEIPT.md` | Receipt |

## Five Layer filter mapping

All five `candidateAllowedForIntakeLayer` call sites in `adaptive-turn.ts` removed (see Notes). Helper remains in `investigation-report-map.ts` unused by adaptive-turn.

## Test results

| Suite | Result |
| --- | --- |
| `scripts/test-di21-h-h3-r1-layer-soft-open.ts` | **PASS** (12) — A1–A4 cross-layer, B1–B2 bounds, C conflict, D1–D2 fallback, E1–E2 INPUT 8 |
| H2-R6 A–F (`test-di21-h-h2-r3-final-ask-path.ts`) | **PASS** (6) |
| H2 contract (`test-di21-h-h2-report-need-contract.ts`) | **PASS** (33) |
| G decouple / primary-qa / G-R1–R5 | **PASS** |
| `pnpm exec tsc --noEmit -p tsconfig.json` | **PASS** |
| `pnpm run build` | **PASS** |
| Browser / Luna E2E | **Not run** |
| `public/sw.js` modified | **No** |
| Model / Provider / routing modified | **No** |
| DB migration | **No** |

## Explicit non-claims

- INPUT 8 completeness **not** solved (H3-R2).
- Catalog P0/P1/P2 priority policy **unchanged**.
- Full H3 **not** complete.
