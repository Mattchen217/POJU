# Eastern OS — live summary, readiness label, persona, 20k Q&A budget

Start HEAD: `8864a070cbfd603ea7cb304ad24c2f935d5694f4`

## Active user-facing prompts audited

| Prompt | Status |
|---|---|
| `understanding-response-model.ts` SYSTEM | **Fixed** — prepends `EASTERN_OS_PERSONA`; no “你是 POJU …” |
| `lib/llm/prompts/eastern-os-persona.ts` | **Rewritten** as product SSOT |
| `answer-interpretation-model.ts` | Internal interpreter (English module role); not user “who are you” surface |
| Delivery / personal-analysis page writers | Still may say POJU internally — **out of this task** (not main Q&A chat identity) |

## Reasoning summary path

`openrouter-responses` (delta / done / part.done / completed.summary[]) → ALS hooks → SSE → `chat-client` → `POJUChatUI` buffers → `ReasoningSummaryPanel` live (waiting caption if empty).

## Readiness vs understanding

- Opening-only (`fact_open_considering_*` / `fact_open_subjective_*`): `progress_percent = null` (not 0%).
- UI title **决策理解** no longer carries the percent; **信息准备程度 N%** is separate when percent is non-null.
- Percent starts after substantive investigation coverage (existing weighted readiness rules unchanged; 100% still requires completion conditions).

## Token budget

`QA_LUNA_MAX_OUTPUT_TOKENS = 20_000` for Understanding (all attempts) and Answer Interpretation. Delivery already at 20k. Default Responses body also 20k when unspecified.
