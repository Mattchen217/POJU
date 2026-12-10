# DI21-H H4-R2 — Confirmed Topic Reassessment & Controlled Blueprint Rebuild

**Status:** H4-R2-FU6 **FAIL** on independent review (D1 High — NL confirm lexicon incomplete). H4-R2 overall **not PASS**. Confirmation semantics moved to **H5-R1** (Primary `pending_control_resolution`); FU7 / lexicon expansion **rejected**. Formal Catalog Blueprint shell from this phase remains.
**H4-R2 Start HEAD:** `4ca2262e5c333efe8ba915bfa23bee847e3a8d82` (H4-R1-FU3 PASS)
**H4-R2-FU6 Start HEAD:** `90f96130106dbc92699bf437a4b11c6725a1b828`
**Stops before:** H4-R3 (do not start); see `DI21-H-H5-R1-PRIMARY-PENDING-CONTROL.md`

### H4-R2-FU1 (confirmation fail-closed + DC binding)

- `parseTopicReassessmentConfirmation`: negation / option–text contradiction never confirms (`I do not accept…`, `1. no`, mixed keep+accept).
- `bindingMatchesSession`: live `dc.version` and `bp.context_id` are authoritative alongside Understanding; stale Understanding alone cannot accept.

### H4-R2-FU2 (contradictory polarity)

- Polarity classes: positive accept, explicit decline (incl. negated-accept), independent `no`, uncertain, and **accept+decline contradiction → uncertain**.
- `No, I accept…` / `2. No, I accept…` → `uncertain` (not silent decline).
- `I do not accept…` remains explicit `decline`; numbered 1/2 must agree with free-text polarity.

### H4-R2-FU3 (Chinese polarity contradiction)

- Chinese decline spans (`不同意…` / `不接受…` / `不愿意接受` / `拒绝…建议` / bare `不，`) enter the same classifier as English.
- Decline spans are stripped before positive accept so `不同意` is never read as `同意`.
- `不同意，但接受建议` / `不，我接受这个主题范围` → `uncertain`.

### H4-R2-FU4 (refusal-prefix false-confirmation)

- Bounded refusal prefixes that embed accept stems: `拒绝接受…` / `拒绝调整主题…` / `不能接受…` / `无法接受…` / `不愿意接受…`.
- Full refusal span stripped before accept check → `拒绝接受建议` is `decline`, not `confirm`.
- Independent later accept still detectable → `拒绝接受建议，但接受主题范围` is `uncertain`.

### H4-R2-FU5 (Chinese negation fail-closed closure)

- **Defect:** Negators like `不要` / `别` / `没有` / `不会` / `不太` / `不能同意` left residual `接受…` / `同意…` unmatched as decline → false `confirm`.
- **Fix:** Bounded `TOPIC_ZH_NEGATED_ACCEPT_RE` (intensifier + negator + accept/agree/confirm object); strip before positive-accept; no unbounded `不.*接受`.
- **Cases:** `不要接受建议` never confirms; `不要接受建议，但接受主题范围` → `uncertain`; positive `我接受建议` / explicit `拒绝接受建议` unchanged.

### H4-R2-FU6 (Chinese negation scope closure)

- **Defect:** FU5 bounded vocabulary still incomplete. Forms such as `不愿` / `不肯` / `不赞成` / `不赞同` / `不认可` / `不想` / `不打算` / `不应该` / `不可以` / `无需` / `尚未` / `不认为应该` left residual `接受…` / `同意…` → false `confirm`. Independent review reproduced confirm on those strings at `90f96130`.
- **Root cause:** `TOPIC_ZH_NEGATED_ACCEPT_RE` enumerated too few negators; `TOPIC_ACCEPT_RE` still matched the embedded positive stem after incomplete strip.
- **Fix:** Expand bounded negator set (incl. FU1–FU5 forms) + optional short bridge (`轻易` / `直接` / `再` / `去`) + intensifier `请`; strip **all** negation/decline spans before positive-accept (multi-clause); still **no** unbounded `不.*接受`.
- **Newly covered constructions (bounded):** `不愿(意)` / `不肯` / `不赞成` / `不赞同` / `不认可` / `不支持` / `不想` / `不打算` / `不准备` / `不应(该)` / `不该` / `不可以` / `不能(够)` / `不认为(应该)` / `无须` / `无需` / `尚未` / `未能` / `不曾` / `还没` / `不乐意` / `不喜欢`, plus bridges as in `不要轻易接受建议` / `请别直接接受…` / `不想再接受…` / `不愿意去接受…`.
- **Clause boundary:** negative clause + independent positive → `uncertain` (e.g. `我不愿接受建议，但我接受另一个主题范围`). Multiple negatives without independent positive → not `confirm`.
- **Regression:** FU6 never-confirm matrix + mixed uncertain cases + positive `我接受建议` / `我同意新的主题范围` / `1` / `1. 我接受建议` retained; FU1–FU5 matrix retained.
- **Commits:** Production `9c646a336c0b8f8f822844ba799120c21f9407d0` · Test `0b7a024bcf174001b7ff01edab5f2e4a461d9495` · Docs (this commit).
- **Execution evidence (local):** H4-R2 54/0 PASS · H4-R1 47/0 PASS · H2 + H2-R6 PASS · H3-R1-FU4 13/0 PASS · H3-R2/FU1 15/0 PASS · G Primary reply decouple 11/0 PASS · Primary QA single-call PASS · `tsc --noEmit` PASS · `pnpm build` PASS · `git diff --check` PASS. Browser/Luna E2E NOT RUN.
- H4-R2 remains **awaiting independent review** after FU6 — not closed / not PASS.

## Goal

Bridge H4-R1’s non-authoritative Topic Reassessment Proposal into a **user-confirmed**, Catalog-driven formal Blueprint rebuild — without silent scope expansion, without Goal Change semantics, and without inventing RealityFacts.

## Product contract

1. Proposal is **pending only** until the user explicitly Accepts or Keeps current scope.
2. Pending never mutates `DecisionBlueprint.topic_tags` / `dir_ids` / `page_07_emit`, DIR set, Need range, or Readiness.
3. Accept rebuilds formal Topic Scope from the **complete confirmed Topic Set** + Active Catalog Pack Union + non-topic base scope.
4. Old topic-only DIRs leave formal scope (deprecated, facts retained); shared DIRs reaggregate; new DIRs stay unknown without evidence.
5. On Accept, clear `last_sent_question`, `adaptive_ask_plan`, and `next_question_plan` (H4-A0 B2) so old asks cannot authorize answers under the new scope.
6. Not `goal_change` — separate control kind `topic_reassessment` and apply path.

## Key code

| Area | Path |
|------|------|
| Catalog confirmed scope | `lib/poju/decision-intake/blueprint.ts` (`resolveConfirmedTopicScope`, `confirmed_topic_codes`) |
| Queue / reject / apply | `lib/poju/decision-intake/topic-reassessment-blueprint-update.ts` |
| Confirm copy + parse | `lib/poju/decision-intake/pending-intake-control.ts` |
| Orchestration | `lib/poju/decision-intake/adaptive-turn.ts` (queue after Path persist; confirm/decline branch) |
| Types | `lib/poju/decision-intake/types.ts` (`topic_reassessment`, binding, change log) |
| Wait-copy | `lib/poju/qa-gpt-luna/wait-copy-types.ts` + `wait-copy-select.ts` |
| Tests | `scripts/test-di21-h-h4-r2-topic-reassessment-blueprint.ts` |

## Accept flow (deterministic)

1. Binding check: `context_id`, `context_version`, `blueprint_version`, `report_information_needs_version`.
2. `ensureDecisionBlueprint({ recompute_scope: true, confirmed_topic_codes })` — Catalog only; no starter_fallback on confirmed path.
3. Deprecate out-of-scope DIRs; reactivate shared; seed new unknowns.
4. `reaggregateDirsOnSession` from existing RealityFacts (no hypothesis→fact).
5. Bump Blueprint + DC versions; Path carry-forward versions; append `blueprint_change_log` (`kind: topic_reassessment`).
6. Clear ask authorization surfaces (`last_sent_question` + plans).
7. Persist via existing C1 persist hook (`dc_topic_reassessment:…`); idempotent on change log / persist skip.

## Decline

Mark control declined; mark proposal `is_effective_proposal: false`; clear control ask surface; Blueprint untouched.

## Explicit non-goals

- No second Topic/DIR/Blueprint store or migration.
- No second Primary LLM call / JSON repair.
- No Regex or static Topic→DIR map as runtime formal authority.
- No reuse of `applyConfirmedGoalChange` as the topic event.
- No H4-R3 work in this phase.

## Test command

```bash
pnpm exec tsx scripts/test-di21-h-h4-r2-topic-reassessment-blueprint.ts
```

Covers pending immutability, accept/decline/idempotency, version binding fail-closed, pack union swaps, RealityFacts retention, B2 ask invalidation, Path/Blueprint version alignment.
