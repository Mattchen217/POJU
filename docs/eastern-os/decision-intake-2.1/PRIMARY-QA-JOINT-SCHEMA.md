# DI2.1 · Primary Q&A Joint Schema (audited inventory)

| Field | Value |
|---|---|
| **Normative for DI21-A** | Yes — implementation must preserve these fields/validators |
| **Audited against** | `main` @ `ed4ec0fd` code: `types.ts`, `answer-interpretation*.ts`, `understanding-response-model.ts` |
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
| `unresolved_aspects[]` | yes (array) | Strings |
| `explanation` | yes | Rationale; not a fact |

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

### Replaced next-question shape

| Legacy | DI2.1 Primary |
|---|---|
| `next_question.selected_candidate_id` + `question_text` + `rationale` | `question_preferences[]`: ordered `{ candidate_id, question_text, rationale }` |

Legacy single `next_question` may be accepted as **compat input** during parse only if `question_preferences` absent: synthesize a one-element preferences list. Production prompt asks for preferences.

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
  question_preferences: Array<{
    candidate_id: string;
    question_text: string;
    rationale: string;
  }>;
  response: {
    response_text: string;
    suggested_replies: SuggestedReply[]; // 0 or 3
  };
  /** H5-R1 — null when no awaiting goal/topic confirmation. */
  pending_control_resolution: {
    control_id: string;
    control_kind: "goal_change" | "topic_reassessment";
    resolution: "accept" | "decline" | "uncertain" | "revise" | "unrelated";
    intent_certainty: "explicit" | "qualified" | "ambiguous";
    evidence_summary: string;
  } | null;
};
```

---

## 3b. Investigation Path · Topic Hypothesis (H4-R1)

Source: `investigation_path` in Primary joint JSON · parsers `parseInvestigationPath` + `validateTopicHypothesis`.

| Field | Required | Notes |
|---|---|---|
| `topic_hypothesis.primary_topic_code` | soft | Catalog pack only: career \| entrepreneurship \| relationship \| relocation \| education; or `null` |
| `topic_hypothesis.secondary_topic_codes[]` | soft | Same closed set; dedupe; drop primary dup; ignore illegal |
| `topic_hypothesis.confidence` | soft | `high` \| `medium` \| `low` (default `low` if missing) |
| `topic_hypothesis.evidence_summary` | soft | Natural-language rationale only — never RealityFact |
| `topic_reassessment_required` | yes (bool) | Model flag only; **not** program authorization |

**Code-derived (never model-authored authority):**

- `validated_topic_codes` / `topic_proposal_dir_ids` (Catalog union)
- `topic_reassessment_proposal` (effective only when required + high + legal primary + set ≠ Blueprint packs)

**Hard boundaries:** Topic hypothesis must not mutate Blueprint `topic_tags` / `topic_dir_ids` / `page_07_emit` / legal_candidates / Need SSOT. Fail-soft: malformed topic fields never fail Primary natural reply or formal-ask parse. No second LLM / JSON repair for topic.

Regex `classifyDecisionTopic()` remains the deterministic init / fallback path and stays separate from model hypothesis provenance.

---

## 4. Validators that must not be dropped

| Validator | Owner |
|---|---|
| `parseAndValidateModelAnswerDraft` | Answer draft schema |
| `answerEventFromModelDraft` + quote grounding | AnswerEvent construction |
| Understanding narrative / response_text minimums (not ZH floors) | Primary parse |
| Legal candidate membership for preferences when `can_ask` | Primary parse + **post-DC revalidation (DI21-B)** |
| `validateFactIdsExist` on understood / assessments | Primary parse |
| Authority-field strip on answer draft | Answer parser |
| **No** automatic JSON repair re-invoke | Primary generation |

---

## 5. Prompt / payload files

| Legacy | DI2.1 Primary |
|---|---|
| `answer-interpretation-model.ts` SYSTEM_PROMPT | Merged into Primary developer prompt (interpretation rules) |
| `understanding-developer-prompt.ts` | Replaced for Primary path: no chart, no PPI, no ZH char floors, preferences not single next_question |
| `understanding-context-payload.ts` / projector | Primary builds USER **without** personal_profile chart |

Legacy modules may remain for non-ordinary control paths until DI21-B closes them; ordinary DI2.1 collecting turns must not invoke both LLM entrypoints.
