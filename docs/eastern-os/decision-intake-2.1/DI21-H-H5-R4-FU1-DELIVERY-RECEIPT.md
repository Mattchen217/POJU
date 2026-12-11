# DI21-H H5-R4-FU1 — Live E2E Harness Integrity Fix

| Field | Value |
|-------|-------|
| **Start HEAD** | `01dbb79c7fdd04f0460368bde0363842131c4392` |
| **Production HEAD** | none (no production code change) |
| **Tests HEAD** | `670547191a4a010db883e4bd434d251ecd6a207e` |
| **Docs HEAD** | `4fe45103e9644b41c39d83ea7978fa44c2d32636` |
| **Final HEAD** | `7ad890fe0341b7416cd3b7a4d98288b70f223ba6` (actual `main` tip after FU1; supersedes earlier `f1d91e51` note) |
| **Branch** | `main` |
| **main = origin/main** | true after push |
| **Verdict** | **H5-R4 still NOT PASS** — harness fixed; live multilingual semantics still unverified |
| **Live API this round** | **not intentionally re-executed** (geo host). One accidental import during offline verify hit the same OpenRouter 403 once; evidence dir restored from Start HEAD; entry guard added |
| **H5-R5** | **not started** |
| **`public/sw.js`** | unchanged |
| **Vercel** | do not claim deploy success from this round |

## Scope (harness only)

This follow-up repairs Live E2E **acceptance infrastructure** only. It does **not** change Primary Agent production prompts, H5-R1/R2/R3 production logic, `adaptive-turn` production path, model/provider/reasoning routing, or authorization rules.

### Files touched

| Path | Role |
|------|------|
| `scripts/h5-r4-live/harness-integrity.ts` | Strict model/HTTP inspect, language script sanity, partitioned summary buckets, topic expectation helpers |
| `scripts/test-di21-h-h5-r4-fu1-harness-integrity-offline.ts` | Offline integrity suite (no OpenRouter) |
| `scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts` | Live runner harness integrity upgrades |
| `docs/eastern-os/decision-intake-2.1/DI21-H-H5-R4-MULTILINGUAL-LIVE-E2E.md` | Pointer + FU1 status |
| `docs/eastern-os/decision-intake-2.1/DI21-H-H5-R4-FU1-DELIVERY-RECEIPT.md` | This receipt |

### Explicit non-goals

- No production semantic system edits
- No model switch / mock JSON / provider fallback
- No new language keyword dictionaries
- No second LLM language judge
- No intentional full Live re-run on this geo-blocked host

## Harness fixes delivered

1. **Strict model identity** — missing metadata fails; exact `openai/gpt-6-luna-pro`; provider must be Azure/OpenAI; no `includes` / default-pass.
2. **Non-invasive fetch observer** — observes OpenRouter Responses request body fields (`model`, `provider.order/only/allow_fallbacks`, `reasoning.effort`, `store`, `stream`); restores `fetch` in `finally`; never stores Authorization / full prompts.
3. **Partitioned accounting** — `completed` / `semantic_failed` / `transport_blocked` / `not_run` separated; 403 → transport_blocked + remaining not_run; `resolution_coverage` only with real structured generation.
4. **Language** — script sanity (empty / leak / CJK|Latin signal) separate from human `language_review` (`pending`|`pass`|`fail`); auto run always sets `pending`; warn never auto-PASS; longer response/question evidence retained for review.
5. **H5-R2** — `select_role` expects status-quo `CODE_A` only + sibling pending intact + item/source ids; PA resolutions assert downstream DC/pending state, not enum alone.
6. **H5-R3** — high-confidence initial topic expectations; clarification records `answer_interpretation` summary + DC/control leak checks; conflict safe cases check facts unchanged + idempotent replay without Primary; intake protection checks streak/provenance/`invalid_gibberish` ban.
7. **Env** — loads `.env.local` then `.env` without overriding existing `process.env`; missing key → `NOT RUN — OPENROUTER_API_KEY missing`, non-zero exit.
8. **Direct-run guard** — `main()` only when script is the process entry (prevents import-triggered Live calls).

## Offline verification (executed this round)

| Suite | Result |
|-------|--------|
| H5-R4-FU1 harness integrity offline | 8 passed, exit 0 |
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
| `git diff --check` (FU1 scripts) | clean |

## Live status

- Prior H5-R4 geo `openrouter_http_403` remains the unresolved **environment** limiter on this host.
- FU1 does **not** claim H5-R4 PASS.
- Next Live attempt must run from a region where `openai/gpt-6-luna-pro` is available, using the repaired harness; do not bypass with alternate models or routing changes.

## Accidental call note

During FU1 offline verification, an `import` of the live runner (before the direct-run guard) triggered **one** additional OpenRouter attempt that again returned geo 403. Evidence under `docs/evidence/di21-h-h5-r4-multilingual-live-e2e/` was **restored from Start HEAD**. That call is not counted as an H5-R4 completion and does not change the NOT PASS verdict.

**STOP** — awaiting independent review. Do not start H5-R5.
