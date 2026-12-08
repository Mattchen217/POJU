# DI21-G Implementation Notes

**Start HEAD:** `1f84f623ffe02595bbf361fce18a8a209e6f0f3c`  
**Scope:** Eastern OS core persona restore (G1) + Primary reply/ask decoupling (G2) + PFA evidence term hover (G3).  
**Not in scope:** model/Provider/High changes, DI21-D/E redesign, `public/sw.js`, Supabase migrations.

| Item | SHA |
| --- | --- |
| Start HEAD | `1f84f623ffe02595bbf361fce18a8a209e6f0f3c` |
| Implementation | `9a38e0af8189192908498f7aedeb1483b7fc72c5` |
| Test | `af79bd8b338778463d308e3c7ee3d768c54fdc75` |
| Docs | `a9dca694074ae76070cb121e22e79a4e8234e473` |
| Tip-lock | `2cc58b42456d56414cc59585ba7d0144b9c446ed` |
| Final Tip | `9e60566ecef6752356da34154840bf8e9bfca059` |
| Parent chain | `1f84f623` → `9a38e0af` → `af79bd8b` → `a9dca694` → `2cc58b42` → `9e60566ecef6752356da34154840bf8e9bfca059` |

## G1 — Unified Eastern OS core persona

### Restore source

Historical Understanding developer persona at
`ed4ec0fde5e58e0bb03c8b4d32f5162a199bf134:lib/poju/decision-intake/understanding-developer-prompt.ts`,
expanded to the DI21-G section inventory (identity, mission, eastern knowledge,
modern knowledge, integrated reasoning, advisor personality, epistemic
boundaries, conversation principles).

### SSOT design

New module: `lib/llm/prompts/eastern-os-core-persona.ts`

- Exports section constants + `EASTERN_OS_CORE_PERSONA` (joined block).
- Primary (`primary-qa-developer-prompt.ts`) and PFA
  (`qa-personal-feature-analysis-prompt.ts`) both embed the **same string**.
- Duty / schema / data-permission rules stay in each model prompt.
- Product self-name in model-visible prompts is **Eastern OS** only (no POJU).

### Duty isolation preserved

| Model | Still true |
| --- | --- |
| Primary | No `personal_profile` / chart; no PPI output; joint AI+understanding+prefs+response schema |
| PFA | Full local profile; `available\|none` only; no DC/Blueprint/ask/Primary writes |

No restored ZH character floors; no merged single-model architecture.

## G2 — Primary natural reply decoupled from ask authorization

### Concepts

1. **Natural reply** — `response.response_text` (chat body).
2. **Question preferences** — model ranking suggestion only.
3. **Authorized ask** — code-validated `AdaptiveQuestionPlan.question_text`.

### Data flow after DI21-G

1. `parsePrimaryQaModelOutput` validates `response_text` independently.
2. Empty/illegal preferences under `can_ask` → `preference_error` on partial
   success; **does not discard** a valid natural reply.
3. `continueEnrichAfterPrimary` early ask-auth failures keep
   `model_response_text` / `suggested_replies` and clear `authorized_question`
   (and `plan` when a selected candidate fails validation).
4. Empty prefs after DC may still authorize a **code Gate** plan; natural reply
   is never replaced by plan text.
5. `resolveAuthorizedAskBubble` validates **ask text only** — never requires
   natural reply to embed `plan.question_text`.
6. `composeCollectingAssistantContent` assembles:
   - natural + authorized ask
   - natural + readiness confirm
   - natural + short ask-fail note (no fake ask)
   - model-failure fallback only when no salvage natural reply
7. `agent.ts` no longer replaces a validated natural reply with the system
   fail-closed bubble solely because ask auth failed.

### Authorization safety

Unauthorized model preferences still never become the user-visible formal ask.
Ask auth failures keep Session in collecting; audit codes remain on
`ask_error` / message meta (`di2_natural_reply_displayed`,
`di2_authorized_ask_displayed`).

## G3 — PFA evidence term hover

### Problem

Server pre-mark could produce many `⟦t:⟧` markers, but
`PersonalFeatureAnalysisCorner` rendered basis via default `RichReadingText`
(`legacy` / chat density → max 2 interactive TermMarks per paragraph).

### Fix

1. `RichReadingText` accepts optional `layer?: MarkLayer`; `layer="evidence"`
   forces evidence rendering on all paragraphs (not only 「依据」 LeadBlocks).
2. PFA corner: `<RichReadingText … layer="evidence" />` for basis only
   (`plain_analysis` unchanged).
3. `markQaPersonalFeatureBasisText`: `maxPerPara: Number.POSITIVE_INFINITY`,
   `oncePerText: false` — aligned with evidence render policy.
4. Still uses `POJU_TERMS` SSOT only; no parallel glossary; no third soft-LLM.

### Test note

Interactive TermMark count is asserted via `react-dom/server` +
`MarkedInline` with `node -r ./scripts/css-cjs-stub.cjs --import tsx …`
(CSS side-effects stubbed). Hover open/close timing is not a live browser E2E
in this suite; `role="button"` TermMark nodes beyond the chat 2-cap are.

## Tests added / updated

| Script | Covers |
| --- | --- |
| `scripts/test-di21-g-core-persona.ts` | Shared SSOT, Eastern OS naming, knowledge, duties |
| `scripts/test-di21-g-primary-reply-decouple.ts` | Parse partial success, compose paths A/B/D/F/G/H/I |
| `scripts/test-di21-g-pfa-evidence-terms.ts` | Mark + evidence vs legacy interactive counts |
| `scripts/test-di21-b-fu4-authorized-ask-bubble.ts` | Updated for ask-only bubble |
| `scripts/test-di21-b-fu6-single-ask-primary.ts` | Updated for ask-only bubble |

## Not verified here (needs site / live)

- Full browser hover enter/leave on PFA corner in production CSS.
- Live OpenRouter Luna E2E for Primary+PFA persona quality.
- Vercel deploy smoke after Tip push.

## Model routing

Unchanged: Primary/PFA still `openai/gpt-6-luna-pro` via existing QA Luna
call path; High reasoning / Provider locks / dual parallel invoke preserved.
