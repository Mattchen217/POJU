# DI21-H H3-R1 Implementation Notes

**Stage:** H3-R1 — End-to-End Intake Layer Soft-open. **Stop after H3-R1. Do not start H3-R2 / H4.**

## Start HEAD

`2a39ec6a213e730f92bf0f6c443a9c7604db42b2`

## What changed

### Soft-open (5 production filters removed)

`lib/poju/decision-intake/adaptive-turn.ts` no longer calls `candidateAllowedForIntakeLayer`:

| Site | Before | After |
| --- | --- | --- |
| `buildLegalCandidatesForUnderstanding` pool filter | Drop non-current-layer candidates | Purpose-only filter; layer kept as metadata |
| Same — `input.plan` inject | Layer allowlist could skip current plan | Purpose-only; plan inject + INPUT 8 break |
| `rebuildAuthorizedCandidate` selected hit | `intake_layer_mismatch` reject | Removed |
| Same — ranked rebuild pool | Layer filter before `planNextAskFromCandidates` | Purpose-only (`purposeFiltered`) |
| `planFromState` planner pool | Layer filter (+ conflict exception) | Purpose/DDR/answered/depth only |

### INPUT 8 boundary (protocol unchanged)

- Plan omitted from `ranked_candidate_ids` is prepended (no silent drop).
- Plan inject shares the same `out.length >= 8` break as ordinary rows.
- Completeness redesign deferred to **H3-R2**.

### Unchanged

- Layer Gate: `deriveIntakeLayerFocus` / `buildIntakeLayerGateSnapshot` / `validateModelIntakeLayer`
- `final_understanding_review` → readiness `can_ask=false`
- Catalog fallback priority / earlyIntakeLayer / protectOpenBlocking semantics
- H2 Path / Need auth / Session equality
- Conflict / pending / intake-control dedicated paths
- REPORT_INFORMATION_NEEDS SSOT; Primary×1 + PFA; models/routing
- `candidateAllowedForIntakeLayer` helper retained in investigation-report-map (unused by adaptive-turn)

## SHAs

| Item | SHA |
| --- | --- |
| Start HEAD | `2a39ec6a213e730f92bf0f6c443a9c7604db42b2` |
| Implementation | `30cec6a00f96b8207ca3bdd553ad4883cd54d6d0` |
| Test | `297c51b3b1012a40f4adb2b80ff341ef031f4f73` |
| Docs / Final Tip | `90dec55cf81e08deb8ef1aa0e61f9a124b4716c0` |
