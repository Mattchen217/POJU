# DI21 P1 / P1-FU1 — Primary Natural Response Salvage → UI Delivery Receipt

**Scope:** Only repair Primary validated `response.response_text` not reaching chat UI.  
**No Prompt / PFA / USER compaction / evidence relaxation / Live Model / deploy.**

## Commits

| Stage | SHA |
|---|---|
| Pre-P1 baseline | `34e91a6330c8593cb2a1ad4c7304694915498923` |
| P1 implementation (mapper fix) | `ffbbe164bb163882bd7d9d7359edb0fc45c356ac` |
| P1-FU1 (this follow-up) | *(recorded after push; see GitHub `origin/main`)* |

P1 was committed and pushed to `origin/main` for independent review. This FU1 receipt supersedes the earlier draft that incorrectly said “No commit / no push” and listed pre-commit HEAD `34e91a63…`.

## Root cause (P1 — accepted)

Loss point: `lib/poju/collecting-dc-turn.ts` → `mapAdaptiveOutcome()`.

For `outcome === "understanding_model_failed"`, mapper spread `...common` then overwrote `model_response_text: undefined`. Agent then rendered only `understanding_model_failed` chrome.

Upstream salvage (parser → adaptive-turn) was already correct. Evidence validation was not loosened.

## Production fix (unchanged in FU1)

Remove forced wipe of `model_response_text` / `suggested_replies` in the `understanding_model_failed` branch. Keep `authorized_question: null`.

## Content flow (verified)

| Layer | Behavior |
|---|---|
| Parser | `unrelated_evidence_anchor` + `salvage_response_text` when natural validated |
| adaptive-turn | `model_response_text = salvage` |
| collecting-dc-turn | **preserves** salvage (P1 fix) |
| `handleUserMessage` | natural + localized ask-auth-failed note; not fail-only bubble |
| `pojuLlmToChatPayload` / SSE `complete` | `response` = assistant content; `authoritative_session` carries same message |
| `readSseAuthoritativeChat` | client success retains `response` + session messages |
| visible → pojuMessages props | assistant `content` unchanged for PojuChat |

## FU1 test coverage

File: `scripts/test-di21-p1-natural-response-salvage-ui.ts`

| # | Coverage |
|---|---|
| 1–3 | Parser salvage / path fail / invalid response |
| 4–5 | adaptive-turn + collecting mapper preserve salvage |
| 6 | compose natural + note |
| 7–9 | Agent unit paths (incl. inject helpers for fail-closed / success) |
| 10 | Source guard: no `model_response_text: undefined` **and** no `suggested_replies: undefined` wipe |
| **11-FU1** | **Real** `handleUserMessage` + `__testOnlyM1Hooks` (no CollectingDcTurn inject): bootstrap init_only → Primary evidence fail → mapper → agent → SSE complete → visible/poju props. Asserts single Primary call, single assistant bubble, no `last_sent_question`, no ask budget debit, `unrelated_evidence_anchor` |
| 12-FU1 | Invalid response end-to-end → fail-only; no forged salvage |

**Browser rendering:** not executed. FU1 asserts message props that PojuChat / RichReadingText would receive (`messages[].content`). No React DOM / Playwright / browser automation.

**Live Model:** not called (hooks only).

## Offline results (FU1)

```
pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-p1-natural-response-salvage-ui.ts
→ 12 passed, 0 failed
browser_rendering_executed=false (props/source-level only)
```

Also: `tsc --noEmit`, `pnpm run build` (then restore `public/sw.js`), `git diff --check` on touched files.

## Files

- `lib/poju/collecting-dc-turn.ts` — P1 production fix (no further change in FU1 unless defect found; none found)
- `scripts/test-di21-p1-natural-response-salvage-ui.ts` — FU1 integration coverage
- `docs/eastern-os/decision-intake-2.1/DI21-P1-NATURAL-RESPONSE-SALVAGE-UI-DELIVERY-RECEIPT.md` — this receipt

## `public/sw.js`

**SHA (git object):** `37c5141667e127bee1bc17ed424643f6d6791827`  
Unchanged. Restored after build if regenerated.

## Out of scope

- Primary / PFA Developer Prompts  
- EASTERN_OS_CORE_PERSONA  
- PFA basis_text / Glossary  
- Primary USER compaction  
- Evidence / authorization schema relaxation  
- Opening-seed `related_dir_ids` production  

**STOP after FU1. Do not start P2.**
