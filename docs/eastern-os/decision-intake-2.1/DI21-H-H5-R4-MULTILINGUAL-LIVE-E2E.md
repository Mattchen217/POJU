# DI21-H H5-R4 — Full Multilingual Live-Model E2E

| Field | Value |
|-------|-------|
| **Start HEAD (original R4)** | `457f11e971d2215da829daf7b38c91b8848b7277` |
| **Final HEAD (original R4 ship)** | `01dbb79c7fdd04f0460368bde0363842131c4392` |
| **H5-R4-FU1 Start → tip** | `01dbb79c` → `7ad890fe0341b7416cd3b7a4d98288b70f223ba6` |
| **H5-R4-FU2 Start HEAD** | `7ad890fe0341b7416cd3b7a4d98288b70f223ba6` |
| **Production HEAD** | none (no production code change in R4 / FU1 / FU2) |
| **Branch** | `main` |
| **Verdict** | **NOT PASS** — geo-blocked Live; FU1/FU2 repaired harness only |
| **Live API (original R4)** | attempted; OpenRouter 403 geo restriction |
| **Live API (FU1 / FU2)** | not intentionally re-executed on this geo host |
| **Actual model requested** | `openai/gpt-6-luna-pro` |
| **Actual providers ordered** | Azure → OpenAI (`allow_fallbacks=false`) |
| **Reasoning effort** | `high` |
| **Locale coverage planned** | `en` / `es` / `fr` / `zh` |
| **Browser E2E** | not run — must not be claimed complete |
| **`public/sw.js`** | unchanged |

## Follow-ups

| Round | Receipt | Result |
|-------|---------|--------|
| FU1 | [`DI21-H-H5-R4-FU1-DELIVERY-RECEIPT.md`](./DI21-H-H5-R4-FU1-DELIVERY-RECEIPT.md) | Independent review: harness gaps remain → **not sufficient** |
| FU2 | [`DI21-H-H5-R4-FU2-DELIVERY-RECEIPT.md`](./DI21-H-H5-R4-FU2-DELIVERY-RECEIPT.md) | Harness verification completion (strict provider, DC state asserts, language finalize) — **H5-R4 still NOT PASS** |

### FU1 review residue (addressed in FU2)

- Provider `includes()` looseness → exact allowlist
- R2/R3/Conflict assertions too structural → RealityFact / source / role / quote checks
- Language review stuck at pending with no finalize path → manifest + finalize script
- FU1 receipt Final HEAD lagged tip → FU2 Start = `7ad890fe` (true main tip after FU1)

## Live block

```text
openrouter_http_403: This model is not available in your region.
```

Re-run the Live runner from a region-allowed environment; then human-edit `language-review-manifest.json` and run `scripts/finalize-di21-h-h5-r4-language-review.ts`. Do not swap models or routing to bypass geo.

**STOP** — awaiting independent review. No H5-R5.
