# DI21 P1 — Primary Natural Response Salvage → UI Delivery Receipt

**Date:** 2026-12-17  
**Scope:** Only repair Primary validated `response.response_text` not reaching chat UI.  
**No commit / no push / no deploy / no live model.**

## Root cause

Loss point: `lib/poju/collecting-dc-turn.ts` → `mapAdaptiveOutcome()`.

Upstream already worked:

1. `parsePrimaryQaModelOutput()` — on Need/path failure, returns `salvage_response_text` when `validatePrimaryNaturalResponse` passed.
2. `generatePrimaryQaTurn()` — preserves salvage on failure.
3. `adaptive-turn.ts` — sets `model_response_text` from salvage when `primary_partial.natural_response === "validated"`.
4. `agent.ts` — if `model_response_text` is present, skips understanding-model-failed-only early return and uses `composeCollectingAssistantContent`.

**Bug:** for `outcome === "understanding_model_failed"`, mapper spread `...common` then **overwrote** `model_response_text: undefined` (and `suggested_replies: undefined`). Agent then saw empty natural reply and rendered only `understanding_model_failed` chrome.

Evidence binding (`unrelated_evidence_anchor` on `fact_opening_0` × `need:dc:DIR-OPT-ON-TABLE`) remains a strict structural reject — **not** loosened.

## Fix

Remove the forced wipe of `model_response_text` / `suggested_replies` in the `understanding_model_failed` branch. Keep `authorized_question: null`. Salvage flows through `...common` like `ask_authorization_rejected`.

## Content flow (after)

| Layer | Before | After |
|---|---|---|
| Parser | salvage present | unchanged |
| adaptive-turn | `model_response_text = salvage` | unchanged |
| collecting-dc-turn | **wiped to undefined** | **preserves salvage** |
| agent early fail | only fail bubble (no natural) | skipped when natural present |
| compose | N/A | natural + ask-auth-failed note |
| assistant message | understanding_model_failed only | natural reply + localized unauthorized-ask note |

## Modified files

- `lib/poju/collecting-dc-turn.ts`
- `scripts/test-di21-p1-natural-response-salvage-ui.ts` (new)

## Diff (production)

```diff
--- a/lib/poju/collecting-dc-turn.ts
+++ b/lib/poju/collecting-dc-turn.ts
@@ -205,6 +205,9 @@ function mapAdaptiveOutcome(turn: {
   if (turn.outcome === "understanding_model_failed") {
+    // Keep independently validated Primary salvage (common.model_response_text).
+    // Wiping it forced agent into understanding_model_failed-only UI even when
+    // validatePrimaryNaturalResponse had already passed. Formal ask stays null.
     return {
       ...
       authorized_question: null,
-      model_response_text: undefined,
-      suggested_replies: undefined,
     };
   }
```

## Offline tests

```
pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-p1-natural-response-salvage-ui.ts
→ 10 passed, 0 failed
```

Coverage:

1. Real-style unrelated opening evidence → `unrelated_evidence_anchor` + salvage  
2. Broken investigation_path → salvage  
3. Invalid response_text → no salvage  
4. adaptive-turn keeps `model_response_text`  
5. collecting-dc-turn mapper no longer wipes  
6. compose shows natural + note, not fail-only  
7. `handleUserMessage` assistant content includes natural  
8. No salvage → still fail-only  
9. Full success → natural + authorized ask  
10. Source guard against reintroducing wipe  

Also: `scripts/test-di21-g-r2-primary-partial-audit.ts` → 8/0  
`tsc --noEmit` → pass  
`pnpm run build` → pass (then `public/sw.js` restored)

Pre-existing unrelated failures (not caused by this fix; not in P1 scope):

- `test-di21-g-r3-production-partial-audit.ts` cases 1/3 (`openrouter_failed` without hooks)  
- `test-di21-g-primary-reply-decouple.ts` parse cases missing investigation_path fields  

Salvage-relevant cases in those suites that ran still passed (R3 #4/#5/#8).

## HEAD / sw.js

- **HEAD:** `34e91a6330c8593cb2a1ad4c7304694915498923` (unchanged; no commit)
- **`public/sw.js` git object SHA:** `37c5141667e127bee1bc17ed424643f6d6791827`

## Out of scope (intentionally untouched)

- Primary / PFA Developer Prompts  
- EASTERN_OS_CORE_PERSONA  
- PFA basis_text / Glossary  
- Primary USER compaction  
- Evidence / authorization schema relaxation  
- Opening-seed `related_dir_ids` production (A2 of broader plan)

**Stop here for independent review of reply path only.**
