# DI2.1 · Primary Q&A Model Contract

| Field | Value |
|---|---|
| **Normative** | Yes |
| **Supersedes** | Separate Answer Interpretation LLM + Understanding Response LLM for ordinary DI2 Q&A |
| **Model config** | Unchanged: existing Luna Pro / Provider / High effort / endpoints — **no retune in DI2.1** |

---

## 1. Role

Primary is the **semantic decision center** for Decision Intake Q&A (H5-R1 Agent work protocol is mounted on every Primary developer prompt).

One call per user turn that jointly covers:

1. User-answer understanding
2. Answer classification
3. Reality-information extraction
4. Source quotes
5. Conflict / unresolved aspect signals
6. Current decision understanding
7. Understanding-summary update suggestions
8. Report-needed information gap analysis
9. Path-owned formal ask (`selected_need_id` + `formal_question`) when asking
10. User-visible natural chat reply
11. **Pending control resolution** when Goal Change / Topic Reassessment confirmation is awaiting (H5-R1)

Natural-language intent for formal confirm/decline is **Primary-owned**. Code authorizes Apply only when `pending_control_resolution.resolution=accept` and `intent_certainty=explicit`, after Schema / control_id / version / Catalog checks. No regex polarity fallback.

It is a **unified Agent contract**, not a naive concatenation of the two old prompts.

---

## 1.1 Audited joint schema (DI21-A)

Normative field inventory (do not invent a thinner JSON from “minimum” wording alone):

→ [`PRIMARY-QA-JOINT-SCHEMA.md`](./PRIMARY-QA-JOINT-SCHEMA.md)

Code SSOT: `lib/poju/decision-intake/primary-qa-model.ts` + `primary-qa-developer-prompt.ts`.

---

## 2. Inputs (allowlist)

### Allowed

- Full conversation history (no silent truncation)
- Current user question / answer
- Current Decision Context
- Blueprint
- UnderstandingState (derived control view — **without** live personal-analysis body as a model duty)
- Full `report_information_needs` (SSOT Needs + status; H5-R5-R3)
- Budget / intake layer / Readiness / control flags

### Forbidden

- `personal_profile.structured`
- `personal_profile.ziwei_closed_set`
- Chart / profile hash for metaphysics
- Personal Feature Analysis artifacts / PPI conclusions
- Traditional metaphysics field dumps or metaphysics conclusions
- `legal_candidates` as Primary selection binding (H5-R5-R3 — HISTORICAL)

Input audits **must** prove Primary USER payload contains neither chart nor PPI/analysis text.

---

## 3. Joint output shape (minimum)

### A. `answer_interpretation`

Must preserve today’s effective fields / validators:

- `classification`
- `extracted_items`
- `semantic_kind`
- `certainty`
- `source_quote`
- `role_code_hint`
- `unresolved_aspects`
- `explanation`

Model **must not** authorize DIR / DDR / fact roles / confirmation. Code owns authorization via existing `answerEventFromModelDraft` path.

### B. `understanding`

Compatible with existing Understanding overlay needs:

- `current_understanding_narrative`
- `understood_labels`
- `need_to_understand`
- `problem_understanding_assessment`
- `desired_outcome_assessment`
- `report_coverage_assessment`
- other fields required by current Understanding overlay contracts

**Must not include** `personal_pattern_insight`.

### C. Path-owned formal ask (`investigation_path`) — H5-R5-R3

Ordinary formal asks are authorized **only** from Path:

```ts
investigation_path: {
  selected_need_id: string | null;   // exact SSOT need_id, or null
  formal_question: string | null;    // verbatim user-facing ask; paired with need
  // … focus / deferred lists / topic_hypothesis …
}
```

| Rule | Authority |
|---|---|
| Choose Need | Primary — any Blueprint+SSOT-legal Need from full `report_information_needs` |
| Validate after selection | Code (`resolvePrimarySelectedNeed` / Path parse) |
| Deliver question | `formal_question` **verbatim** (no `generateQuestionText` rewrite) |
| Ordinary Code Gate Need pick | **Forbidden** |
| `must_ask` | Obligation signal only — **never** authorizes code to pick Need |

**HISTORICAL (not current authority):** `question_preferences[]` / `selected_candidate_id` / Primary binding to `legal_candidates`. Prefer-list ranking must not authorize ordinary formal asks.

### D. `response`

- `response_text` — mature, interpersonal, user-visible; **not** a field dump or chain-of-thought report
- Formal next-question wording lives on Path `formal_question` (not preferences)
- Optional up to three distinct suggested replies

---

## 4. Multilingual length rule (hard)

**Delete** all Primary-prompt Chinese character floors, including but not limited to:

- ≥ 180 Chinese characters
- ≥ 280 Chinese characters
- ≥ 80 Chinese characters
- any Chinese-only fixed character minimum

Length is driven by communicative need, locale, and content quality:

- Accurate understanding of user expression
- Natural response to **user-expressed** emotion (no invented feelings/events)
- Valuable judgment without padding
- Clear fact vs hypothesis vs unknown
- Natural handoff to next question when asking
- Avoid repetition, templates, over-explanation

**Forbidden:** expanding text merely to hit a quota.

---

## 5. Natural expression (anti–step-broadcast)

Primary `response_text` must not:

- Narrate the model’s private reasoning checklist to the user
- Open every turn with “你刚才表达的是…” / equivalent boilerplate
- Re-list information the user already stated
- Lock into fixed “restate → analyze → gaps → next question” every turn
- Broadcast internal fields or report module structure

Depth of investigation remains; **delivery style** changes.

---

## 6. Fail-closed generation

- Schema / JSON failure → fail closed for that Primary attempt.
- **No** automatic second generation invoke to “fix JSON.”
- **No** fallback to legacy Understanding Response after Answer Interpretation failure.
- **No** extra generic Chat LLM on successful DI2.1 path.
- User-initiated retry is allowed and must be logged as such.

---

## 7. Cleanup obligations (implementation)

Adjust / replace as needed (non-exhaustive):

- `understanding-context-payload.ts`
- `understanding-user-context-projector.ts`
- `understanding-developer-prompt.ts`
- `understanding-response-model.ts` (Primary path)
- Answer-interpretation model entrypoints consumed by ordinary turns
- Types + callers

Legacy `personal_pattern_insight` may remain on types for old sessions; DI2.1 Primary **must not** emit or require it.
