# DI21-H H5-R2 — Pending Answer Semantic Ownership by Primary Agent

**Status:** delivered on `main` (awaiting independent review)  
**Start HEAD:** `9ad75fb99a2433a4fa72a5853ec553e09062d321`  
**Stops before:** H5-R3 / H5-R4  
**H5-R1:** closed; `pending_control_resolution` unchanged

## Goal

Move Pending Answer clarification **semantics** from deterministic NL parsers to the existing Primary Agent structured field `pending_answer_resolution`.

**Core principle:** Primary decides what the user meant; code decides whether that judgment may legally land via the existing `PendingBindChoice` / AnswerEvent / DC writer path.

## Architecture

| Layer | Owns |
|-------|------|
| Primary | Role / certainty / constraint-confirm / definition / refuse / unclear / unrelated interpretation (any language) |
| Code | Schema, item_id + source_turn_id binding, authorized role list, reason↔resolution validity, retry bounds, idempotency, DC persist |
| Forbidden | Regex/keyword polarity as Pending Answer authority; second LLM for clarification; silent fallback to deprecated parsers |

### Structured field (separate from H5-R1)

```json
{
  "item_id": "<resolving item_id>",
  "source_turn_id": "<original pending source turn>",
  "resolution": "select_role|explicit|estimated|cannot_determine|confirm_constraint|keep_estimate|still_uncertain|definition_as_fact|refuse|unclear|unrelated",
  "role_code": "<exact authorized code or null>",
  "evidence_summary": "<short auditable rationale>"
}
```

- Do **not** reuse `pending_control_resolution`.
- Model must not emit authority write fields (`user_confirmed`, `verification_level`, `fact_roles`, `dir_ids`, `dc_write`, RealityFact drafts).

### USER context

`pending_answer_context` is mounted when an active `PendingAnswerResolution` exists: item ids, source quote/statement, clarification question, authorized role options (exact codes), attempts/max, siblings (context only).

### Fail-closed

Primary transport / schema / missing / binding mismatch / unauthorized role:

- No DC write
- No unclear-attempt bump
- Pending item preserved
- Auditable `persist_error` (`pending_answer_resolution_*`)
- No deterministic semantic fallback

`unrelated`: keep item, no attempt bump, no write.  
`unclear`: existing max-2 attempt policy.  
`refuse`: existing `rejectPendingItem` audit path.

### Clarification turn idempotency

Handled clarification `source_turn_id` is recorded (`pending_answer_clarif:<session>:<turn>` / rejected_at_turn_id). Duplicate turn → `idempotent_replay`, no second Primary call.

## Key code

| Area | Path |
|------|------|
| Schema + authorize + USER context | `pending-answer-resolution-primary.ts` |
| Work protocol §E2 | `primary-qa-developer-prompt.ts` (`PRIMARY_AGENT_WORK_PROTOCOL_H5_R2`) |
| Parse / USER mount | `primary-qa-model.ts` |
| Handler wiring (one Primary call) | `adaptive-turn.ts` `handlePendingAnswerResolutionTurn` |
| Deprecated NL parsers | `pending-answer-resolution.ts` — kept for historical tests only; not on production path |

## Tests

- `scripts/test-di21-h-h5-r2-pending-answer-primary.ts` — production-path structured hooks (no NL regex fixtures in production)
- Offline regression bridge: `scripts/fixtures/test-answer-interpretation-hook.ts` synthesizes Primary structured fields for legacy hook-based suites (test-only)

## Out of scope

- Goal Change / Topic Reassessment (H5-R1)
- Unrelated park-and-resume
- Intake Protection / topic classify (H5-R3)
- Multilingual live-model E2E (H5-R4)
- Ordinary-turn Answer Interpretation redesign
- `public/sw.js`
