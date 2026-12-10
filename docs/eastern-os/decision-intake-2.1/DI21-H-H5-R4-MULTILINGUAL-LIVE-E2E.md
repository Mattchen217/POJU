# DI21-H H5-R4 — Full Multilingual Live-Model E2E

| Field | Value |
|-------|-------|
| **Start HEAD (original R4)** | `457f11e971d2215da829daf7b38c91b8848b7277` |
| **Final HEAD (original R4 ship)** | `01dbb79c7fdd04f0460368bde0363842131c4392` |
| **H5-R4-FU1 Start HEAD** | `01dbb79c7fdd04f0460368bde0363842131c4392` |
| **Production HEAD** | none (no production code change in R4 or FU1) |
| **Branch** | `main` |
| **Verdict** | **NOT PASS** — live transport geo-blocked; FU1 repaired harness only |
| **Live API (original R4)** | attempted; blocked by OpenRouter 403 geo restriction |
| **Live API (FU1)** | not intentionally re-executed on this geo host |
| **Actual model requested** | `openai/gpt-6-luna-pro` |
| **Actual providers ordered** | Azure → OpenAI (`allow_fallbacks=false`) |
| **Reasoning effort** | `high` |
| **Locale coverage planned** | `en` / `es` / `fr` / `zh` (from `i18n/routing.ts`) |
| **Primary generation count (original R4 host)** | 1 attempted live generation, then 56 cases `not_run` |
| **Browser E2E** | not run |
| **`public/sw.js`** | unchanged |
| **Vercel** | do not claim deploy success while status pending |

## What was delivered (original H5-R4)

1. **Live runner:** `scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts`
   - 57-case matrix covering H5-R1 / R2 / R3 / Conflict Clarification across `en/es/fr/zh`
   - Real `callQaGptLunaJson` via observing `primaryQaLunaCaller` wrapper (no mock JSON)
   - Production Adaptive Turn / bootstrap / authorization / in-memory C1 persist overrides
   - Evidence under `docs/evidence/di21-h-h5-r4-multilingual-live-e2e/`
2. **Transport block record:** `docs/evidence/di21-h-h5-r4-multilingual-live-e2e/TRANSPORT-BLOCK.md`

## H5-R4-FU1 (harness integrity)

Independent review found harness gaps (loose model identity, Latin-only language auto-pass, weak R2/R3 state asserts, mixed transport/semantic/not_run accounting).

**FU1 receipt:** [`DI21-H-H5-R4-FU1-DELIVERY-RECEIPT.md`](./DI21-H-H5-R4-FU1-DELIVERY-RECEIPT.md)

FU1 repairs the Live runner + offline integrity helpers only. H5-R4 remains **NOT PASS** until a region-allowed host completes Live with the repaired harness and human `language_review=pass` on user-facing cases.

## Live API block (why NOT PASS)

From this agent host, production Luna routing returned:

```text
openrouter_http_403: This model is not available in your region.
failed_routing_step: Gate Endpoints with Geo Restrictions
```

`OPENROUTER_API_KEY` is present. No model switch, provider fallback, or mock Primary output was introduced. Remaining cases were recorded as `not_run` after the first confirmed geo block so evidence stays honest.

**Re-run requirement:** Execute the same script from an environment where `openai/gpt-6-luna-pro` is region-available; independent review must inspect per-case evidence, not only exit code 0.

## Known limitations

- Live multilingual semantic verification could not complete on this host due to OpenRouter geo restriction on GPT-6 Luna Pro.
- H5-R4 PASS criteria require successful live coverage of all four locales, required semantic branches, and human language review — not met here.
- No production semantic/code changes were made in R4 or FU1.

**STOP** — awaiting independent review / re-run in a region-allowed environment. No H5-R5 started.
