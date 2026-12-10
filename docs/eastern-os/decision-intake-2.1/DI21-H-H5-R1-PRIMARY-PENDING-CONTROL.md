# DI21-H H5-R1 — Primary Agent Work Protocol & Pending Control Semantic Ownership

**Status:** H5-R1 on `main` (awaiting independent review — not PASS)
**Start HEAD:** `60988e94dbc205bf074c857cb92e2f9ca705cde0`
**Production:** `187905aef4f4dceb9f1b068da83a68393eac53c1`
**Tests:** `ecfcd36f1f477729fe80833f11be5050249e37ad`
**Stops before:** H5-R2

## Goal

1. Mount a durable **Primary Agent work protocol** on every Primary Q&A invoke.
2. Move Goal Change / Topic Reassessment **confirmation semantics** from NL regex to Primary structured `pending_control_resolution`.
3. Keep H4-R2 Catalog Blueprint apply, version binding, idempotency, and formal authorization in code.

## Architecture

| Layer | Owns |
|-------|------|
| Primary | Intent for accept / decline / hesitate / revise / unrelated (any language) |
| Code | Schema, control_id/kind match, `bindingMatchesSession`, Catalog rebuild, idempotency, persist |
| Forbidden | Regex/wordlist polarity as Apply authority; second LLM; FU7 lexicon expansion |

Authorization rule: Apply only when `resolution=accept` **and** `intent_certainty=explicit`. Missing/invalid structure → uncertain (clarify); **never** fall back to `parseTopicReassessmentConfirmation` / `parseGoalChangeConfirmation`.

## Key code

| Area | Path |
|------|------|
| Work protocol | `primary-qa-developer-prompt.ts` (`PRIMARY_AGENT_WORK_PROTOCOL_H5_R1`) |
| Schema + USER context | `primary-qa-model.ts`, `pending-control-resolution.ts` |
| Confirm wiring | `adaptive-turn.ts` `handlePendingIntakeControlTurn` |
| Legacy parsers | `pending-intake-control.ts` — deprecated; not on production confirm path |

## Out of scope (later H5)

- Pending Answer wordlist semantics → H5-R2
- Intake Protection semantic pre-gates / initial `topic-classify` → H5-R3
- Full multilingual live-model E2E → H5-R4

## H4-R2 relationship

H4-R2-FU6 independent review = **FAIL** on NL confirm completeness (D1 High). H5-R1 does **not** reopen FU7. Formal Blueprint shell from H4-R2 remains; confirmation semantics move here.
