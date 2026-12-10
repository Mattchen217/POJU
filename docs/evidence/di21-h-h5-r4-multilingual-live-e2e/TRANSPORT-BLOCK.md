# H5-R4 Live Transport Block

**When:** 2026-12-10  
**Environment:** Cursor / Grok Build agent host running the repository locally  
**Requested model:** `openai/gpt-6-luna-pro`  
**Reasoning effort:** `high`  
**Provider order:** Azure → OpenAI (`allow_fallbacks=false`)

## Result

Live Primary generation via production `callQaGptLunaJson` → OpenRouter Responses API returned:

```text
openrouter_http_403: This model is not available in your region.
failed_routing_step: Gate Endpoints with Geo Restrictions
```

`OPENROUTER_API_KEY` is present (length 73). The request was formed with the production model and routing. No alternate model, provider fallback, or mock JSON was used.

## Implication

H5-R4 cannot be marked PASS from this execution environment until live `openai/gpt-6-luna-pro` generations succeed without geo-restriction. The runner, 57-case matrix, and evidence harness are delivered for re-run where the model is region-available.
