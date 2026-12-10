# DI21-H H5-R4 — Full Multilingual Live-Model E2E

| Field | Value |
|-------|-------|
| **Start HEAD** | `457f11e971d2215da829daf7b38c91b8848b7277` |
| **Production HEAD** | none (no production code change) |
| **Tests HEAD** | `782138cbea1c1abd91c6bf4ca6d416c9e6109808` |
| **Docs HEAD** | `da15f03f36ab2c20765698ce314098a04b641f66` |
| **Final HEAD** | `a81c4a3ce872aa7caecaea41487bd1aff00526a9` |
| **Branch** | `main` |
| **main = origin/main** | true after push |
| **Verdict** | **NOT PASS** — live transport geo-blocked |
| **Live API** | executed (attempted); blocked by OpenRouter 403 geo restriction |
| **Actual model requested** | `openai/gpt-6-luna-pro` |
| **Actual providers ordered** | Azure → OpenAI (`allow_fallbacks=false`) |
| **Reasoning effort** | `high` |
| **Locale coverage planned** | `en` / `es` / `fr` / `zh` (from `i18n/routing.ts`) |
| **Primary generation count (this host)** | 1 attempted live generation, then 56 cases marked `not_run` after transport block |
| **Browser E2E** | not run |
| **`public/sw.js`** | unchanged |
| **Vercel** | report after push |

## What was delivered

1. **Live runner:** `scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts`
   - 57-case matrix covering H5-R1 / R2 / R3 / Conflict Clarification across `en/es/fr/zh`
   - Real `callQaGptLunaJson` via observing `primaryQaLunaCaller` wrapper (no mock JSON)
   - Production Adaptive Turn / bootstrap / authorization / in-memory C1 persist overrides
   - Evidence under `docs/evidence/di21-h-h5-r4-multilingual-live-e2e/`
2. **Transport block record:** `docs/evidence/di21-h-h5-r4-multilingual-live-e2e/TRANSPORT-BLOCK.md`

## Live API block (why NOT PASS)

From this agent host, production Luna routing returned:

```text
openrouter_http_403: This model is not available in your region.
failed_routing_step: Gate Endpoints with Geo Restrictions
```

`OPENROUTER_API_KEY` is present. No model switch, provider fallback, or mock Primary output was introduced (forbidden by H5-R4). Remaining cases were recorded as `not_run` after the first confirmed geo block so evidence stays honest.

**Re-run requirement:** Execute the same script from an environment where `openai/gpt-6-luna-pro` is region-available; independent review must inspect per-case evidence, not only exit code 0.

## Offline regressions (executed)

| Suite | Result |
|-------|--------|
| H5-R1 | 11 passed, exit 0 |
| H5-R1-FU1 | 9 passed, exit 0 |
| H5-R1-FU2 | 6 passed, exit 0 |
| H5-R1-FU3 | 7 passed, exit 0 |
| H5-R1-FU4 | 6 passed, exit 0 |
| H5-R2 | 19 passed, exit 0 |
| H5-R3 | 14 passed, exit 0 |
| H5-R3-FU1/FU2 | 13 passed, exit 0 |
| Primary single-call | ok, exit 0 |
| `pnpm exec tsc --noEmit` | exit 0 |
| `pnpm build` | exit 0 |
| `git diff --check` | clean |

## Known limitations

- Live multilingual semantic verification could not complete on this host due to OpenRouter geo restriction on GPT-6 Luna Pro.
- H5-R4 PASS criteria require successful live coverage of all four locales and required semantic branches — not met here.
- No production semantic/code changes were made in this round.

**STOP** — awaiting independent review / re-run in a region-allowed environment. No H5-R5 started.
