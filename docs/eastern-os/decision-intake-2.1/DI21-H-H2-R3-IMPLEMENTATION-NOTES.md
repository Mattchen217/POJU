# DI21-H H2-R3 Implementation Notes

**Stage:** H2-R3 — Final Ask Rejection Must Clear Investigation Path. **Stop after H2-R3. Do not enter H3/H4.**

## Start HEAD

`bcf232f1778be8ab2ccf81dd3b5aca128d0e9e44`

## What changed

### 1. Rejection clears Path selected pair

- Added `clearInvestigationPathSelectedPair()` — clears `selected_candidate_id` / `selected_need_id` while preserving `StoredInvestigationPath` version / context identity, `current_focus`, Need classification lists, and topic reassessment fields.
- `buildAskAuthorizationRejectedResult()` now always applies that clear so every `askAuthFailed()` exit (`scope_budget_reject`, `candidate_not_in_ranked_set`, `intake_layer_mismatch`, `missing_dc_or_blueprint`, need ineligible, etc.) returns `plan=null`, `authorized_question=null`, `outcome=ask_authorization_rejected`, and null Path selected pair on both Understanding and Session.

### 2. Path selected pair only after final validation

- Ordinary and Init no longer commit Path selected pair before `continueEnrichAfterPrimary()` (reason `pending_final_ask_validation`).
- `continueEnrichAfterPrimary()` commits selected pair only when final `nextPlan` exists and maps via `resolveFormalAskCandidateNeed()` to `nextPlan.candidate_id`.
- On final refuse, selected pair is cleared.

### 3. Unchanged

- H2-R2 Need authorization rules, `can_ask`/`must_ask`, SSOT, PFA provenance, conflict/pending/intake-control, LLM/provider config, INPUT/OUTPUT 8, no H3/H4.

## SHAs

| Item | SHA |
| --- | --- |
| Start HEAD | `bcf232f1778be8ab2ccf81dd3b5aca128d0e9e44` |
| Implementation | `7b0e92ab076fe13bacda5e7097cbef5be1b0549c` |
| Test | `db8acf79881c4d5cb116f4ff090156e34ddae3bd` |
| Docs / Final Tip | `f69c34caa7c582975d0a8e433a048e3bfd02a4d6` |

Notes and Receipt use the same Final Tip. No stale / placeholder SHAs after tip-lock.