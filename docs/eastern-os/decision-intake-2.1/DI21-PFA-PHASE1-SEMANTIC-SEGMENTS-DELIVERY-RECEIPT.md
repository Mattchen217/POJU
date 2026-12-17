# PFA Phase-1 — Semantic projection + basis_segments delivery receipt

**Status:** Implementation complete — awaiting independent review. Do **not** treat as PASS until reviewed.

## SHAs

| | |
|---|---|
| Start HEAD (baseline) | `1bca2e77401f9f0537751b49d599ca853caad871` |
| Final HEAD | `1fc95759489105b769ad1043d164b1835d2af875` (code `fe625301`; tip includes this annotate) |
| `public/sw.js` SHA (unchanged) | `37c5141667e127bee1bc17ed424643f6d6791827` |

## Scope completed

1. **Wuxing SSOT** — `wood/fire/earth/metal/water` display names → Wood/Fire/Earth/Metal/Water (+ zh/es/de/fr). Definitions state Eastern Five-Element symbolic concepts. No duplicate slugs.
2. **Pattern structure** — `inferPatternHeuristic` emits `concepts` / `relation` / `qualification`; `ProfileStructured.pattern_structure` retained.
3. **Semantic projection** — `buildPfaSemanticProjection` builds `semantic_interpretation` + `allowed_term_manifest` from local chart + SSOT (raw facts kept).
4. **Output protocol** — PFA main path uses `basis_segments` `{type:text|term}`; code validates term_id ∈ manifest, source_fields, non-zh Han ban; `composeBasisFromSegments` → SSOT markers. Legacy free-text `basis_text` marking (`encodeAndPolishDeliveryEvidence` / `markCaiGuanCoPresenceCompositional`) **exited** PFA generate path.
5. **Schema** — `di21-c-qa-personal-feature-v2`.
6. **Offline tests** — DI21-C (15), DI21-G (9), live-failure-repair R3 (21 total file). `tsc --noEmit` clean. `pnpm run build` clean. `git diff --check` clean for Phase-1 files. `sw.js` restored.

## Example input (conceptual)

```json
{
  "personal_profile": {
    "structured": { "day_master": "丙火日主", "pattern": "财官同现倾向", "yong_shen": "water", "...": "..." },
    "semantic_interpretation": {
      "day_master": { "concept_term_id": "day_master", "stem_term_id": "stem_bing", "element_term_id": "fire" },
      "pattern": { "pattern_id": "caiguan_shuangxian", "concepts": ["class_cai_xing", "class_guan_xing"], "relation": "co_presence", "qualification": "tendency" },
      "roles": { "yong_shen": { "role_term_id": "yong_shen", "element_term_id": "water" } }
    },
    "allowed_term_manifest": [{ "term_id": "water", "localized_name": "Water", "localized_definition": "..." }]
  }
}
```

## Example output (conceptual)

```json
{
  "status": "available",
  "plain_analysis": "Your profile …",
  "basis_segments": [
    { "type": "text", "text": "Support role is " },
    { "type": "term", "term_id": "yong_shen", "source_fields": ["structured.yong_shen"] },
    { "type": "text", "text": " linked to " },
    { "type": "term", "term_id": "water", "source_fields": ["structured.yong_shen"] }
  ],
  "source_fields": ["structured.yong_shen"]
}
```

Code composes `basis_text` / `basis_text_marked` with `⟦t:…⟧`; UI unchanged (GlossaryText / RichReadingText).

## Chinese free-text mark path exited (proof)

- `qa-personal-feature-analysis.ts` no longer imports `encodeAndPolishDeliveryEvidence` / `markCaiGuan…`.
- Generate path calls `composeBasisFromSegments` only.
- Parse rejects `legacy_basis_text_rejected` when model returns free-text `basis_text` without segments.

## Explicitly NOT done

- Primary ask authorization / 三选一
- Full Primary vs PFA prompt independence audit
- Primary USER token optimization
- Live Model / OpenRouter / Deploy
- P4

## STOP

Await independent code review. Do not declare PASS.
