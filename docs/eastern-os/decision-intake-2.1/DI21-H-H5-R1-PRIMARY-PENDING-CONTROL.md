# DI21-H H5-R1 — Primary Agent Work Protocol & Pending Control Semantic Ownership

**Status:** H5-R1-FU4 on `main` (awaiting independent review — not PASS)
**Start HEAD (H5-R1):** `60988e94dbc205bf074c857cb92e2f9ca705cde0`
**H5-R1-FU1 Start HEAD:** `6f5bca830029c8d903c92ce4d237fbf87db6ae64`
**H5-R1-FU2 Start HEAD:** `7b93335b5975acceade43321c305d665def53ab6`
**H5-R1-FU3 Start HEAD:** `c416b8d7de5eb94fa609acf09a0be698a263ed74`
**H5-R1-FU4 Start HEAD:** `a5c5aa34480151f06a4d8c7caffaf08c80956ccd`
**Stops before:** H5-R2 _(H5-R2 delivered separately; see `DI21-H-H5-R2-PENDING-ANSWER-PRIMARY.md`)_

## Goal

1. Mount a durable **Primary Agent work protocol** on every Primary Q&A invoke.
2. Move Goal Change / Topic Reassessment **confirmation semantics** from NL regex to Primary structured `pending_control_resolution`.
3. Keep H4-R2 Catalog Blueprint apply, version binding, idempotency, and formal authorization in code.

### H5-R1-FU1 (resolution closure)

- **D1:** `revise` / `unrelated` are no longer collapsed into `uncertainAttempt` (which could `closed_uncertain` after 2 tries). Revise reforms pending proposal; unrelated keeps pending without attempt increment.
- **D2:** Goal Change production-path integration tests cover accept / decline / hedges / missing / wrong binding / extract-without-Apply / revise / unrelated.
- **Commits:** Production `dd84191fc90ff213034a62c4f29b7c036983067f` · Tests `b20fbfb4e3284180ffbd0df9a203e15b463a41b9` · Docs `7b93335b5975acceade43321c305d665def53ab6`.

### H5-R1-FU2 (revision provenance + replay)

- **D1:** Successful Goal/Topic `revise` records `last_revise_turn_id`, appends to `control.source_turn_ids` via `withControlSourceTurn`, and mints a new `item_id` (`proposal_revision` + `proposal_origin_item_id`) so stale accepts cannot authorize the new proposal. `controlSourceTurnIds` also indexes `target_source_turn_id` / `last_revise_turn_id`; active-control handling short-circuits duplicate `source_turn_id` before Primary.
- **D2:** Real duplicate-submit proofs for Goal confirm apply, Goal revise, and Topic revise on `runAdaptiveQuestionTurn` (no second Primary; Blueprint/Change Log unchanged).
- **Deferred:** unrelated “park confirm, answer other question, then resume” product behavior.
- **Commits:** Production `435624a09fd6d6120873b46042d39cbccafa0074` · Tests `6e59ab932643cddb21b3aa19d9384a0e5ae0be4e` · Docs `c416b8d7de5eb94fa609acf09a0be698a263ed74`.

### H5-R1-FU3 (final proposal provenance + revision-ID uniqueness)

- **D1:** `BlueprintChangeRecord` uses `appliedProposalProvenance`: Goal prefers `target_source_*`; Topic prefers `last_revise_turn_id` + raw `last_revise_statement`. Original `source_*` preserved. Topic revise no longer writes model `evidence_summary` into raw provenance.
- **D2:** Shared `mintRevisedProposalItemId` keeps `_rN` suffix untruncated; long origins get a stable hash so lineages do not collide.
- **Deferred:** unrelated park-and-resume (unchanged).
- **Commits:** Production `f500341649efe3abf99ad9387cafb4de65214cf2` · Tests `5ad3861cc64fad952751d0ffb024289bd921d1d7` · Docs `a5c5aa34480151f06a4d8c7caffaf08c80956ccd`.

### H5-R1-FU4 (Topic initial provenance guard)

- **D1:** `queueTopicReassessmentControl` / `applyConfirmedTopicReassessment` fail closed without attributable raw user provenance; `continueEnrichAfterPrimary` never invents `primary_*` user source turns on `init_only`. Path hypothesis may remain non-authoritative until a real answer turn provides provenance.
- **Deferred:** unrelated park-and-resume (unchanged).
- **Commits:** Production `6babe541cc8cb5aef775de98360ef959999bec6e` · Tests `4d0cd7c77bc313d1b15f3e1dd30475f1f5076f2f` · Docs (this commit).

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
