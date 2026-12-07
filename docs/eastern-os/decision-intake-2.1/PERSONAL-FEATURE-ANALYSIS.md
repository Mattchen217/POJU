# DI2.1 · Per-Turn Personal Feature Analysis

| Field | Value |
|---|---|
| **Normative** | Yes |
| **Suggested module** | `lib/poju/decision-intake/qa-personal-feature-analysis.ts` |
| **Not** | Freeze-bound M3 `personal-analysis.ts` ten-chapter report task |
| **Not** | Live `UnderstandingState.personal_pattern_insight` for DI2.1 |

---

## 1. Purpose

Each ordinary Q&A turn with a usable local chart may produce **one** independent personal-feature artifact:

- Vernacular reading targeted at **this turn’s** question / user utterance  
- Professional metaphysics basis grounded in the **full** local chart  
- Deterministic term marking via existing report evidence SSOT (no extra LLM)

---

## 2. Inputs (per turn)

Must load via **`resolveEffectiveQaChartModules()`** (baseline `f2657ca4` fix):

- Full BaZi `structured`  
- Effective `ziwei_closed_set` (bound **or** birth fallback — same text the model sees)  
- Availability / completeness / calculation schema version  
- Current formal decision goal  
- Current intake / investigation stage  
- Current question being answered  
- This turn’s user utterance  
- Necessary reality background / constraints for context (read-only)  

### Forbidden input practices

- Pre-filtered `relevant_traits` / palace / ten-god / shensha shortlists as the only chart feed  
- Feeding only `chart_lines` personality labels instead of full computed structure  
- Using `matrix_payload.structured` alone while skipping fallback rebuild / effective Ziwei  

`profile_hash` / fingerprint identifies chart provenance for **this** turn’s validation. It is **not** a cross-turn cache key for reusing analysis text.

---

## 3. Independence

Each run creates new:

- `analysis_id`  
- `source_turn_id`  
- `source_question_id` (when applicable)  
- `schema_version`  

**Forbidden:**

- Reusing prior-turn analysis as this turn’s conclusion  
- Treating historical PPI / Understanding PPI as current DI2.1 analysis  
- Reusing analysis body because chart fingerprint + decision question matched  

If the model finds insufficient chart relevance → `status: "none"` (no invented content).

---

## 4. Output contract

```json
{
  "status": "available",
  "plain_analysis": "…",
  "basis_text": "…",
  "source_fields": ["structured.day_master", "structured.da_yun"],
  "analysis_notes": []
}
```

### Statuses

| Status | Meaning |
|---|---|
| `available` | Valid plain + basis + verified source_fields |
| `none` | No substantive chart relevance this turn |
| `unavailable` | No usable local chart — **do not invoke** model |
| `failed` | Invoke/validation failure |

### `plain_analysis` (when available)

- Deep, natural vernacular aimed at **this** question  
- No bare classical metaphysics jargon in user-visible plain layer  
- No invented life events / behaviors  
- No absolute fatalistic prediction  
- Not generic personality tag soup (“稳定锚点”, empty “自主边界” substitutes, etc.)

### `basis_text` (when available)

- Real chart-grounded professional judgment  
- May keep traditional terms  
- Must show structure / cause links in natural connective language  
- Not a bare term list; not invented chart data or invented term maps  

### `source_fields`

- Must pass existing **deep** path existence checks (`localChartSourceFieldExists` / successors)  
- Invented paths → reject artifact (fail or degrade per implementation AC; never display as available)

---

## 5. Term marking (no third LLM)

Reuse report evidence discipline **without** `runEvidenceSoftGenerate()` locale-polish LLM:

Study / reuse (deterministically):

- `lib/llm/sanitize/term-marking.ts`  
- `lib/terms/prepare-display-pipeline.ts`  
- `components/cross-product/GlossaryText.tsx`  
- `components/cross-product/RichReadingText.tsx`  
- `components/cross-product/EvidenceBlock.tsx`  
- `lib/glossary/pojulife-terms.ts`  
- Related pipeline-v3 evidence helpers for **marking ideas only**

Rules:

1. Model emits connective vernacular + real traditional terms in `basis_text`.  
2. Code verifies `source_fields`.  
3. Code marks terms via existing marker / SSOT.  
4. UI renders with existing marked inline / rich reading components.  
5. Display names / definitions / locales come from **POJU_TERMS** only.  
6. No parallel term dictionary; no ad-hoc string-replace table in Q&A.

Five-locale SSOT must work; do not hardcode Chinese-only Q&A gloss maps.

---

## 6. Write boundary (hard)

Analysis returns a **display artifact only**. Code must **not** write it into:

- `decision_context` / RealityFacts / Constraints / Definition / Hypotheses / Conflicts  
- `decision_understanding` as live conclusion store  
- `decision_blueprint`  
- Readiness / progress / Gate  
- Freeze / report delivery  

`personal_analysis_profile` may continue as **chart binding / availability**, not as an analysis database.

Legacy `personal_pattern_insight` fields may remain for old sessions; DI2.1 **must not** generate/update them as current conclusions or show them on DecisionUnderstandingPanel.

---

## 7. Relationship to M3 report personal analysis

| | DI2.1 Q&A | M3 Freeze report |
|---|---|---|
| When | Each ordinary turn (if chart usable) | After Freeze |
| Shape | plain + basis + source_fields | Ten-chapter heavy artifact |
| Reuse | Epistemics, real cites, basis discipline, term SSOT | Full report task / validation / lifecycle |
| LLM polish | **Forbidden** extra polish call | Existing report pipeline (unchanged) |

---

## 8. Parallelism

Starts with Primary Q&A when chart usable. Failure/timeout of analysis **must not** roll back a successful Primary + CAS chat turn. See `TURN-ORCHESTRATION.md`.
