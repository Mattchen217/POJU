# DI21-H H5-R3 — Primary-Owned Intake Protection, Initial Topic Classification, and Pending Intake Clarifications

## Ownership boundary

| Responsibility | Owner |
| --- | --- |
| Natural-language meaning (invalid / unknown / declined / uncertain / correction / answer) | Primary |
| Opening / Goal Change topic meaning + `stakeholder_relevance` | Primary |
| `insight_mismatch` / `unresolved_aspect` clarification meaning | Primary |
| Enum / schema validation | Code |
| Catalog legality for topic codes → DIR / DDR / `page_07_emit` | Code |
| Invalid streak / warning / lockout / expiry / continue token | Code |
| Blueprint / DC persistence, idempotency, provenance | Code |

Primary is not a second classifier model. Each eligible user turn still has **exactly one** Primary Q&A call.

## Structured fields (separate from H5-R1 / H5-R2)

- `intake_protection_resolution` — `{ kind, evidence_summary }`
  - Kinds: `invalid_off_topic | invalid_unusable | valid_unknown | valid_declined | valid_skip | valid_uncertain | valid_correction | valid_answer`
  - Code-owned only: empty input, exact `__INTAKE_CONTINUE__`, lockout/terminated/expired preflight
- `investigation_path.topic_hypothesis` — Catalog codes + `stakeholder_relevance` (`material | not_material | uncertain`)
- H5-R1 `pending_control_resolution` — Goal Change / Topic Reassessment confirmation only
- H5-R2 `pending_answer_resolution` — Pending Answer only

Do not merge these into one generic resolution object.

## Sequencing

```
User message
  → code-only session / lockout / empty / continue-token / replay preflight
  → one Primary Q&A call
  → validate intake_protection_resolution
  → apply Intake Protection state machine
  → if blocked: stop before DC write
  → else existing answer / pending handlers
```

Fail-closed on Primary transport / schema miss: no streak bump, no lockout, no DC / Blueprint write, no pending attempt bump, session recoverable. No regex classifier fallback.

## Initial topic vs confirmed topic

- `initial_topic_codes` — Primary’s high-confidence Catalog codes for opening / Goal Change target (may seed initial scope without a separate user confirm)
- `confirmed_topic_codes` — H4-R2 / H5-R1 Topic Reassessment explicit user confirmation only

Later Topic Reassessment still requires H5-R1 explicit confirmation. Primary may re-analyze topics each turn; that must **not** silently mutate formal Blueprint.

## Clarifications

`insight_mismatch` / `unresolved_aspect` use the existing control `interpret()` Primary call with `requires_pending_control_resolution === false`. Do not use `pending_control_resolution` for these phases. Unknown / vague / unrelated → bounded uncertainty path; substantive correction → existing DC writer.

## Deprecated (no production semantic call sites)

- `classifyIntakeInput` / `isGibberish` / `isUnusableNoise`
- `isControlClarificationUncertain`
- `classifyDecisionTopic`
- `stakeholdersHint`

Retained for legacy tests only.
