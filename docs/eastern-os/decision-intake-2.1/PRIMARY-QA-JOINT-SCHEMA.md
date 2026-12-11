# DI2.1 · Primary Q&A Joint Schema (audited inventory)

| Field | Value |
|---|---|
| **Normative for DI21-A** | Yes — implementation must preserve these fields/validators |
| **Audited against** | H5-R5-R3 Path-owned ask · code: `primary-qa-model.ts`, `primary-qa-developer-prompt.ts`, `report-need-primary-contract.ts`, Adaptive Turn · topic/conflict fields retained from H4/H5-R3 |
| **Product rules** | `PRIMARY-QA-MODEL-CONTRACT.md` |

This document is the **schema audit** required before merging Answer Interpretation + Understanding Response into one Primary call. Developers must not invent a thinner JSON from the contract’s “minimum” wording alone.

---

## 1. Answer Interpretation — model draft (`ModelAnswerDraft`)

Source: `lib/poju/decision-intake/types.ts` · parser `parseAndValidateModelAnswerDraft`.

| Field | Required | Notes |
|---|---|---|
| `classification` | yes | Enum: clear_answer, partial_answer, vague_answer, unknown, declined, correction, supplement, contradiction, goal_change, insight_mismatch, off_topic, invalid_input, estimate |
| `extracted_items[]` | yes (array; may be empty) | Each item below |
| `extracted_items[].text` | yes | Short label; not stored as fact statement |
| `extracted_items[].semantic_kind` | yes | `reality_fact` \| `constraint` \| `definition_patch` |
| `extracted_items[].role_hint` | nullable | Legacy; not authorization |
| `extracted_items[].role_code_hint` | nullable | Full `v1/dir/.../role/...` or null; code authorizes |
| `extracted_items[].certainty` | yes | `explicit` \| `estimated` \| `unclear` |
| `extracted_items[].source_quote` | yes | Verbatim user excerpt |
| `extracted_items[].source_start` / `source_end` | optional | UTF-16 offsets; verified or reject |
| `extracted_items[].constraint_category` / `rigidity` | required nullable | H5-R5-R1; enum-legal when `semantic_kind=constraint`; else null |
| `unresolved_aspects[]` | yes (array) | Strings |
| `explanation` | yes | Rationale; not a fact |
| `goal_change_target_quote` | nullable string | H5-R5-R2: verbatim span of proposed new decision target in this turn's user statement; null when absent/unrelated/accept-decline. Code grounds only — never extracts via language grammar. Does not authorize Blueprint Apply. |

**Must preserve:** authority-field strip (`collectAuthorityFields`), quote grounding via `answerEventFromModelDraft`, role authorization by code (never model).

**Primary joint nesting:** `answer_interpretation: ModelAnswerDraft` (same shape).

---

## 2. Understanding Response — model output (minus PPI)

Source: `DecisionUnderstandingModelOutput` · `validateOutput` in `understanding-response-model.ts`.

| Field | Required | Notes |
|---|---|---|
| `current_understanding_narrative` | yes | ≥ ~12 chars; no Decision:/Open needs: stats dump |
| `understood_labels[]` | yes (array) | `{ label, fact_ids[] }`; fact_ids validated against DC |
| `need_to_understand[]` | yes (array) | label, priority P0\|P1\|P2, necessity, why_it_matters, optional report_use, related_dir_ids |
| `problem_understanding_assessment` | yes | statement, supporting_fact_ids, unresolved_ambiguities, sufficient_proposal |
| `desired_outcome_assessment` | yes | same shape |
| `report_coverage_assessment` | yes | missing_required_sections[], notes (compat: rationale→notes) |
| `current_intake_layer` | optional echo | Code layer remains authoritative |
| `suggested_replies` | soft | Exactly 3 distinct or degrade to [] — never fail-close turn |
| `response_text` | yes | User-visible chat body |

### Removed from Primary (DI2.1)

| Field | Action |
|---|---|
| `personal_pattern_insight` | **Must not** appear in Primary output or Primary USER chart feed |
| Chart / `personal_profile.structured` / `ziwei_closed_set` | **Must not** appear in Primary USER |

### Formal-ask shape (H5-R5-R3 current)

| Authority | Shape |
|---|---|
| **Current** | `investigation_path.selected_need_id` + `investigation_path.formal_question` (paired; both null = no formal ask) |
| **HISTORICAL** (not current authority) | `question_preferences[]` / `next_question.selected_candidate_id` / Primary selection bound to `legal_candidates` |

Prefer-list / candidate-id fields may still appear on parse types for fixture compat; they **must not** authorize ordinary formal asks.

---

## 3. Joint Primary output (normative)

```ts
type PrimaryQaModelOutput = {
  answer_interpretation: ModelAnswerDraft; // omitted / stub only on init_only
  understanding: {
    current_understanding_narrative: string;
    understood_labels: Array<{ label: string; fact_ids: string[] }>;
    need_to_understand: Array<{
      label: string;
      priority: "P0" | "P1" | "P2";
      necessity: "required" | "optional";
      why_it_matters: string;
      report_use?: string;
      related_dir_ids: string[];
    }>;
    problem_understanding_assessment: LayerAssessmentProposal;
    desired_outcome_assessment: LayerAssessmentProposal;
    report_coverage_assessment: ReportCoverageAssessmentProposal;
    current_intake_layer: IntakeLayerFocus | null;
  };
  /** HISTORICAL — parse compat only; never authorizes ordinary formal ask (H5-R5-R3). */
  question_preferences: Array<{
    candidate_id: string;
    question_text: string;
    rationale: string;
  }>;
  /**
   * H5-R5-R3 — Path-owned formal ask.
   * Current authority: selected_need_id + formal_question (not selected_candidate_id).
   */
  investigation_path: InvestigationPathModelOutput;
  response: {
    response_text: string;
    suggested_replies: SuggestedReply[]; // 0 or 3
  };
  /** H5-R1 — null when no awaiting goal/topic confirmation. Independent contract. */
  pending_control_resolution: PendingControlResolution | null;
  /** H5-R2 — null when no active pending answer. Independent contract. */
  pending_answer_resolution: PendingAnswerResolution | null;
  /** H5-R3 — required on eligible collecting turns; protection state machine only. */
  intake_protection_resolution: IntakeProtectionResolution;
  /**
   * H5-R3-FU1 — null when no active Conflict Clarification.
   * Independent contract; must not merge with H5-R1 / H5-R2 fields.
   */
  conflict_clarification_resolution: ConflictClarificationResolution | null;
};
```

These four semantic resolution fields are **separate contracts**. Do not merge, overload, or substitute one for another.

| Field | Round | Owns |
|---|---|---|
| `pending_control_resolution` | H5-R1 | Goal Change / Topic Reassessment confirmation only |
| `pending_answer_resolution` | H5-R2 | Pending Answer clarification only |
| `intake_protection_resolution` | H5-R3 | Intake Protection classification / streak / lockout input only |
| `conflict_clarification_resolution` | H5-R3-FU1 | Active Conflict Clarification fact selection only |

**Conflict Clarification user-facing reply (H5-R3-FU2):** On valid Conflict Clarification outcomes (authorized select with successful C1 persist, or keep-open uncertain / unrelated / neither_accurate / ambiguous), Adaptive Turn must surface the same Primary `response.response_text` (and validated `suggested_replies`) via `AdaptiveTurnResult.model_response_text` / `suggested_replies`. Response text never authorizes a fact, conflict mutation, formal ask, or DC write. Fail-closed paths (schema/binding failure, protection block, transport failure, idempotent replay without Primary) must not invent or promote a chat body to appear successful.

**Conflict Clarification USER payload (read-only):** `conflict_clarification_context` when active includes:

- `conflict_id` — active open conflict
- `authorized_fact_ids` — exact current option set
- corresponding option statements
- `clarification_question_text`
- `requires_conflict_clarification_resolution: true`

**Conflict authorization rule:** only `select_fact` + `intent_certainty: "explicit"` + `selected_fact_id` exactly in the current authorized option set may enter `clarifyConflict` + C1 persist. All other resolutions keep the conflict open.

---

## 3b. Investigation Path · formal ask (H5-R5-R3) + Topic Hypothesis (H4-R1 → H5-R3-FU1)

Source: `investigation_path` in Primary joint JSON · parsers `parseInvestigationPath` + `validateTopicHypothesis` · code: `report-need-primary-contract.ts`.

### Formal ask (current authority)

| Field | Required | Notes |
|---|---|---|
| `selected_need_id` | soft (null = no ask) | Exact SSOT `need_id`; Primary chooses any Blueprint+SSOT-legal Need from full `report_information_needs` |
| `formal_question` | paired with need | Non-null iff `selected_need_id` set; delivered **verbatim** to the user — code must not rewrite via `generateQuestionText` |
| `selection_reason` / focus / deferred lists | soft | Derived Path judgment only |

**Ownership rules (H5-R5-R3):**

1. Primary selects Need + writes `formal_question`.
2. Code validates after selection (`resolvePrimarySelectedNeed` / Path parse); illegal Need → fail closed (no first-of-list remap).
3. Ordinary asks: **no Code Gate Need pick**.
4. `must_ask` is an obligation signal only — it does **not** authorize code to pick Need.
5. USER carries full Needs SSOT; **not** a Primary-selection bind to `legal_candidates`.

**HISTORICAL (not current authority):** `question_preferences` / `selected_candidate_id` / `legal_candidates` as Primary-selection binding.

### Topic hypothesis

| Field | Required | Notes |
|---|---|---|
| `topic_hypothesis.primary_topic_code` | soft | **Only** an exact value from `USER.topic_classification_context.legal_topic_codes` (Active Catalog), or `null` |
| `topic_hypothesis.secondary_topic_codes[]` | soft | Exact values from the same supplied list only; dedupe; drop primary dup; ignore illegal |
| `topic_hypothesis.confidence` | soft | `high` \| `medium` \| `low` (default `low` if missing) |
| `topic_hypothesis.evidence_summary` | soft | Natural-language rationale only — never RealityFact |
| `topic_reassessment_required` | yes (bool) | Model flag only; **not** program authorization |

**Active Catalog is the only runtime source of legal Topic Pack codes.** There is no fixed five-code allowlist in the Primary prompt or schema. Future Catalog additions must not require prompt/enum edits.

When `topic_classification_context.catalog_ok` is false, the legal list is empty, confidence is low, or codes are missing/invalid: remain **core-only** (`primary_topic_code=null`, `secondary_topic_codes=[]`). **No regex classifier fallback** is permitted in production initial topic classification or Goal Change scope rebuilding.

**Code-derived (never model-authored authority):**

- `validated_topic_codes` / `topic_proposal_dir_ids` (Catalog union via `validateTopicHypothesis`)
- `topic_reassessment_proposal` (effective only when required + high + legal primary + set ≠ Blueprint packs)

**Hard boundaries:** Topic hypothesis must not mutate Blueprint `topic_tags` / `topic_dir_ids` / `page_07_emit` / Need SSOT. Fail-soft: malformed topic fields never fail Primary natural reply or formal-ask parse. No second LLM / JSON repair for topic.

`classifyDecisionTopic()` is **deprecated legacy** code retained for historical tests only. It has **no production semantic call sites** and must not be described or used as an active initialization or fallback path.

---

## 4. Validators that must not be dropped

| Validator | Owner |
|---|---|
| `parseAndValidateModelAnswerDraft` | Answer draft schema |
| `answerEventFromModelDraft` + quote grounding | AnswerEvent construction |
| Understanding narrative / response_text minimums (not ZH floors) | Primary parse |
| Path `selected_need_id` ∈ SSOT + Blueprint-legal; `formal_question` structure | Primary parse + Adaptive Turn (H5-R5-R3) |
| `validateFactIdsExist` on understood / assessments | Primary parse |
| Authority-field strip on answer draft | Answer parser |
| **No** automatic JSON repair re-invoke | Primary generation |

---

## 5. Prompt / payload files

| Legacy | DI2.1 Primary |
|---|---|
| `answer-interpretation-model.ts` SYSTEM_PROMPT | Merged into Primary developer prompt (interpretation rules) |
| `understanding-developer-prompt.ts` | Replaced for Primary path: no chart, no PPI, no ZH char floors; formal ask via Path |
| `understanding-context-payload.ts` / projector | Primary builds USER **without** personal_profile chart; full Needs, no legal_candidates bind |

Legacy modules may remain for non-ordinary control paths until DI21-B closes them; ordinary DI2.1 collecting turns must not invoke both LLM entrypoints.
