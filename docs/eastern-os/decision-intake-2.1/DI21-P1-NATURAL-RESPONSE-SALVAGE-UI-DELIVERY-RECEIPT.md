# DI21 P1 / P1-FU1 / P1-FU2 — Primary Natural Response Salvage → UI Delivery Receipt

**Scope:** Only repair Primary validated `response.response_text` not reaching chat UI.
**No Prompt / PFA / USER compaction / evidence relaxation / Live Model / deploy.**

## Commits

| Stage | SHA |
|---|---|
| Pre-P1 baseline | `34e91a6330c8593cb2a1ad4c7304694915498923` |
| P1 implementation (mapper fix) | `ffbbe164bb163882bd7d9d7359edb0fc45c356ac` |
| FU1 integration test | `2b7dfece37ad0adae99f632dcf6271b26b6959db` |
| FU1 receipt SHA annotation | `2f3f5bf744f11f676eaef93139cb94b71f7ef267` |
| FU2 | `dd3968b77ae163b36ca354364c4b5e27217affd6` |
| FU2 receipt SHA annotation | `131240256d342cc022254578a2d18b7752c0c8d8` |

## Root cause (P1 — accepted)

`mapAdaptiveOutcome()` wiped `model_response_text` on `understanding_model_failed`. Removed. Evidence validation unchanged. `authorized_question` stays null.

## FU2 changes

### Production frontend helper (shared SSOT)

New module: `lib/poju/chat-transcript-messages.ts`

| Export | Role |
|---|---|
| `filterVisibleChatMessages(session)` | Same filters as former POJUChatUI `visibleMessages` |
| `sessionToPojuChatMessages({ session, deliveryPageActive, paintPendingUser })` | Exact props shape passed to PojuChat |

`components/poju/POJUChatUI.tsx` now calls these helpers (no parallel inline map).
Regression test calls **the same** `sessionToPojuChatMessages` on the authoritative session from `readSseAuthoritativeChat()`.

### DC persistence spy

Test 11 records every persist via:

- `__setM1rPersistForTests` → `source: m1r_bootstrap`
- `dcCollectPersist` → `source: dc_collect`

Assertions (typed fields / key prefixes, not JSON string search):

- ≥1 legitimate `dc_seed:*` bootstrap write with Decision Context + reality facts
- **0** `dc_collect:*` writes on init_only Primary evidence failure
- Every recorded `next` has no `last_sent_question`, no `adaptive_ask_plan`
- Final `decision_understanding` **must exist** before budget checks (not null-coalesced)
- `session_asked_count === 0` and `remaining_hard_budget === hard_budget_limit`
- Primary called exactly once; no legacy interpret/understanding hooks

## Content flow

Parser salvage → adaptive → collecting mapper → agent → SSE complete → **`sessionToPojuChatMessages`** → PojuChat props.

## Offline results

```
pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-p1-natural-response-salvage-ui.ts
→ 13 passed, 0 failed
browser_rendering_executed=false (props/source-level only; production helper tested)
```

Also: `tsc --noEmit`, `pnpm run build` (restore `public/sw.js`), focused related suites.

## Files (FU2)

- `lib/poju/chat-transcript-messages.ts` (new)
- `components/poju/POJUChatUI.tsx` (wire helper; no behavior change)
- `scripts/test-di21-p1-natural-response-salvage-ui.ts`
- `docs/eastern-os/decision-intake-2.1/DI21-P1-NATURAL-RESPONSE-SALVAGE-UI-DELIVERY-RECEIPT.md`

## `public/sw.js`

**SHA (git object):** `37c5141667e127bee1bc17ed424643f6d6791827`
Unchanged.

## Out of scope

- Primary / PFA prompts
- USER compaction
- Evidence / ask authorization relaxation
- Opening-seed `related_dir_ids` production

**STOP after FU2. Do not start P2.**
