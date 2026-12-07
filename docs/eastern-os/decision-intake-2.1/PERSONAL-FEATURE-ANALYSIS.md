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

## 1.1 Model / Provider / effort (hard · closed)

Personal Feature Analysis **must** use the **same POJU GPT-6 Luna Pro Responses JSON** execution family as current Q&A / Understanding Luna calls — **not** M3 `main_delivery` routing or any alternate model-selection path.

| Knob | Contract |
|---|---|
| Model | `openai/gpt-6-luna-pro` only |
| Transport | Existing Luna Pro Responses JSON invoke path (`callLLM` / qa-luna helpers as used by DI2 Q&A today) |
| Provider | Existing Azure / OpenAI Luna Provider selection **and** session-locked Provider constraints — unchanged |
| Effort | Existing **High** reasoning policy for this product surface — **do not retune** for DI2.1 |
| Fallback | **No** automatic alternate-model fallback on analysis failure |
| Locale polish | **No** third LLM (`runEvidenceSoftGenerate` polish, etc.) |
| Reasoning summary | Analysis reasoning / provider summary streams **must be closed or isolated** from Primary chat live reasoning summary — never merge analysis summaries into the main chat bubble / Primary SSE summary |

This does **not** require Primary Q&A and Personal Analysis to share an identical reasoning-profile *label* if the codebase already distinguishes profiles — it **does** forbid inventing a new model, Provider, effort, endpoint, or M3 delivery route for this task.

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
- `attempt_id` (or equivalent) on every **explicit user retry** — see §3.2  

**Forbidden:**

- Reusing prior-turn analysis as this turn’s conclusion  
- Treating historical PPI / Understanding PPI as current DI2.1 analysis  
- Reusing analysis body because chart fingerprint + decision question matched  

If the model finds insufficient chart relevance → model returns `status: "none"` (no invented content).

### 3.1 Trigger scope (which turns start analysis)

| Turn class | Start Personal Feature Analysis? |
|---|---|
| Fresh-session **`init_only`** that produces a normal Primary assistant reply | **Yes**, if usable local chart |
| Ordinary collecting turns: answer / supplement / correction that produce a normal Primary assistant reply | **Yes**, if usable local chart |
| No usable local chart | **No** model invoke → code status `unavailable` |
| Pure system / control outcomes that do **not** produce a normal Primary chat reply (terminate, expire, reject, paywall, authority hard-fail, etc.) | **No** — do not force analysis to hit call-count cosmetics |
| Explicit user **retry** of an existing assistant message’s analysis | **Yes** — analysis only; **never** re-run Primary Q&A |

Historical PPI must never become the current turn’s DI2.1 conclusion.

### 3.2 Explicit retry idempotency

User retry must:

- Target **one** assistant message / `source_turn_id`  
- Allocate a new `attempt_id` (or equivalent)  
- Cancel or ignore stale in-flight attempts for that message  
- Never overwrite a completed `available`/`none` artifact with a racing older attempt  
- Never re-invoke Primary Q&A  

---

## 4. Output contract

Model JSON (only these model statuses):

```json
{
  "status": "available",
  "plain_analysis": "…",
  "basis_text": "…",
  "source_fields": ["structured.day_master", "structured.da_yun"],
  "analysis_notes": []
}
```

### Status ownership (hard)

| Status | Owner | Meaning |
|---|---|---|
| `available` | **Model** → then code validates | Valid plain + basis + verified source_fields |
| `none` | **Model** | Model judges insufficient chart relevance this turn |
| `unavailable` | **Code only** | No usable local chart — **do not invoke** model |
| `failed` | **Code only** | Invoke / transport / validation failure |
| `interrupted` | **Code only** (client) | Pending local task lost SSE / page lifecycle — see UI contract |

The model **must not** emit `unavailable` / `failed` / `interrupted`. Those are program states.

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

Starts with Primary Q&A when chart usable and trigger scope (§3.1) says yes. Failure/timeout/interrupt of analysis **must not** roll back a successful Primary + CAS chat turn. See `TURN-ORCHESTRATION.md`.

---

## 9. Request lifecycle (no cloud resume)

Analysis runs only inside the originating browser request / in-flight server task for that turn.

Because artifacts and tasks **must not** be cloud-persisted (Session / Redis / DB / Inngest):

- The product **must not** claim analysis continues after the user closes the tab or kills the SSE.  
- Completed artifacts live in **local** IndexedDB (or equivalent) and restore on refresh.  
- Pending without a live reader → client sets `interrupted` / `failed` — never infinite pending.  
- User may retry that message’s analysis only.  
