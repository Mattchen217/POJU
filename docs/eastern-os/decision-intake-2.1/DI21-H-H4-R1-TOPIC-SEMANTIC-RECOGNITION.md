# DI21-H H4-R1 — Topic Semantic Recognition

**Stage:** H4-R1-FU3 implemented — stop for independent review. **Do not start H4-R2.**

**H4-R1 Start HEAD:** `9e5da84cf2bcf6d5473ddcd9c4883e2a9c2a4aa1`

**H4-R1-FU1 Start HEAD:** `850b5af0fc40e5dea5af53f25705dd6b00c885d0`

**H4-R1-FU2 Start HEAD:** `e764944750c4e2e9838bb14e52a153c2bc47a278`

**H4-R1-FU3 Start HEAD:** `0137609a65ccbcf70bcf5041f24ae92c30014f76`

## 1. Goal & boundary

| In scope | Out of scope (H4-R2+) |
| --- | --- |
| Structured `topic_hypothesis` inside existing Primary×1 JSON | Blueprint rebuild / formal DIR add-delete |
| Catalog Topic Code validation + multi-tag DIR Union as **proposal** | Writing `topic_tags` / `topic_dir_ids` / `page_07_emit` |
| Effective Topic Reassessment Proposal (non-authoritative) | Topic approval UI / control flow |
| Version-bound storage on `StoredInvestigationPath` | Converting topic change → `goal_change` |
| Keep regex `classifyDecisionTopic()` as init/fallback | Fixing H4-A0 B1/B2 production issues; Need SSOT; H2/H3 auth |

**Product rule:** Topic change ≠ decision-goal change. Model suggestion ≠ program authorization. Formal Blueprint remains the only investigation-scope authority.

## 2. Primary Topic Hypothesis JSON contract

Inside `investigation_path`:

```json
{
  "topic_hypothesis": {
    "primary_topic_code": "career",
    "secondary_topic_codes": ["relocation"],
    "confidence": "high",
    "evidence_summary": "用户当前需要权衡是否接受需要搬迁的工作机会。"
  },
  "topic_reassessment_required": true
}
```

| Field | Rule |
| --- | --- |
| `primary_topic_code` | One Catalog pack code or `null` |
| `secondary_topic_codes` | Catalog packs with independent decision relevance only |
| `confidence` | `high` \| `medium` \| `low` |
| `evidence_summary` | Short NL rationale — never RealityFact |
| Forbidden from model | `proposed_dir_ids` / `proposed_ddr_ids` |

**Runtime** legal packs = Active Catalog `rule.topic_code` values only (not a hardcoded allowlist).

Production Catalog v1 currently defines: `career` | `entrepreneurship` | `relationship` | `relocation` | `education`.

Non-Catalog codes (`timing`, `strategic_choice`, `other`, `finance`, `health`, …) are rejected when absent from loaded rules.

Prompt SSOT: `primary-qa-developer-prompt.ts` §B3b. Schema inventory: `PRIMARY-QA-JOINT-SCHEMA.md` §3b.

## 3. Catalog validation (sole runtime authority · FU1)

Module: `lib/poju/decision-intake/topic-hypothesis.ts`

1. Load ACTIVE Topic Applicability Catalog (`loadTopicApplicability`).
2. Build legal code set **only** from loaded `rules[].topic_code` (`legalCodesFromRules` — no static filter).
3. Drop illegal / duplicate / primary-secondary dups; record rejects.
4. Cap secondaries at Catalog legal-code count.
5. Catalog load failure → `status: catalog_unavailable` (fail-closed; no DIR).
6. DIR only via Catalog mapping — model DIR/DDR ignored; `topicPackDirUnion` matches rule codes only.
7. **Fail-soft:** topic field errors never fail Primary natural reply / Path parse / formal-ask validation; no second LLM; no JSON repair re-invoke.
8. `CATALOG_TOPIC_PACK_CODES` remains a **static typing / docs aid only** — it does **not** participate in runtime legality.

## 4. Multi-tag Union (non-authoritative)

- `multi_tag_ok: true` — keep all validated decision-relevant packs (no silent `PRIMARY_ORDER` discard of model hypothesis secondaries).
- Union = Catalog rule order, deduped `target_dir_id` list → `topic_proposal_dir_ids`.
- **H4-R1 Union never writes Blueprint.** Formal scope expansion remains H4-R2 + confirmation.

Regex init path still uses its own primary-selection behavior for **deterministic Blueprint seed**; provenance stays separate from model hypothesis.

## 5. Topic Reassessment Proposal conditions

### Formal Topic Pack set (FU1 — not `topic_tags`)

`formalBlueprintTopicPackCodes(blueprint)` reverse-maps:

- `blueprint === null | undefined` → fail-closed (`ok: false`, `reason: blueprint_unavailable`) — missing Blueprint is **not** “zero packs” (FU3).
- Require `page_07_emit === true` and `scope_source !== "starter_fallback"`.
- Intersect `Blueprint.dir_ids` with Active Catalog `target_dir_id`.
- Emit distinct `topic_code` in Catalog rule order.
- Catalog load failure → fail-closed (`ok: false`).
- **Never** use `topic_tags` or `initial_seed_dir_ids` as formal-pack authority (`topic_tags` are classifier notes; PRIMARY_ORDER may seed only one pack DIR).

### Effective proposal

Effective (`is_effective_proposal: true`) **only if all** hold:

1. `topic_reassessment_required === true`
2. `confidence === "high"`
3. Legal Catalog `primary_topic_code`
4. Catalog load OK (hypothesis + formal reverse-map)
5. Validated pack set **≠** formal DIR-derived pack set (order-insensitive)

Otherwise: may still store `topic_hypothesis`, but proposal is non-effective. Model flag alone is never authorization.

## 6. Why Blueprint is not model-writable

`parseInvestigationPath` / `attachTopicHypothesisToPathFields` only attach derived fields on Path. They do not call Blueprint builders, do not mutate `topic_tags` / `dir_ids` / `page_07_emit`, do not expand `legal_candidates`, and do not write RealityFacts or Report Information Needs.

## 7. Context / Blueprint version binding

Stored on existing `StoredInvestigationPath`:

- `context_id` / `context_version` / `blueprint_version` / `report_information_needs_version` / `assessed_at`
- plus validated hypothesis + proposal fields

Carry-forward uses `isDerivedJudgmentCurrent` / `carryForwardDerivedJudgments`. Version mismatch drops the entire Path (including topic proposal). No second Topic database.

## 8. Tests (H4-R1-FU3 executed)

### FU2 addendum (test-only)

`FU2-F` calls real `parsePrimaryQaModelOutput` with a SSOT `always` Need (`need:dc:DIR-DEF-QUESTION`), mapped `cand_a`, non-null Path selected pair, and a legal `question_preferences` row. Under topic missing / malformed / illegal-code anomalies it asserts prefs + selected pair survive, then `decideOrdinaryFormalAskAuthorization` returns `authorize=true` for the same candidate/need.

### FU3 addendum

`formalBlueprintTopicPackCodes(null|undefined)` returns `ok: false` / `blueprint_unavailable`. Valid high hypothesis + `topic_reassessment_required` with Blueprint null does **not** yield an effective proposal. Path parse without Blueprint stays fail-soft.

| Suite | Command | Result |
| --- | --- | --- |
| H4-R1 Topic Semantic Recognition (+ FU1/FU2/FU3) | `pnpm exec tsx scripts/test-di21-h-h4-r1-topic-semantic-recognition.ts` | **PASS** (47) — executed |
| H2 contract (33) | `pnpm exec tsx scripts/test-di21-h-h2-report-need-contract.ts` | **PASS** (33) — executed |
| H2-R6 (6) | `pnpm exec tsx scripts/test-di21-h-h2-r3-final-ask-path.ts` | **PASS** (6) — executed |
| H3-R1-FU4 (13) | `pnpm exec tsx scripts/test-di21-h-h3-r1-layer-soft-open.ts` | **PASS** (13) — executed |
| H3-R2 + FU1 (15) | `pnpm exec tsx scripts/test-di21-h-h3-r2-candidate-completeness.ts` | **PASS** (15) — executed |
| G Primary reply decouple (11) | `pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-g-primary-reply-decouple.ts` | **PASS** (11) — executed |
| Primary QA single-call | `pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-primary-qa-single-call.ts` | **PASS** — executed |
| DI21-B adaptive turn | `pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-b-adaptive-turn-integration.ts` | **PASS** (14) — executed |
| Typecheck | `pnpm exec tsc --noEmit -p tsconfig.json` | **PASS** — executed |
| Build | `pnpm build` | **PASS** — executed |
| Browser / Luna E2E | — | **NOT RUN** |
| Vercel deploy | — | **pending** (must not claim production deploy success) |

### Baseline evidence: m2-3 / m1 (detached checkout, no history rewrite)

Method: `git checkout --detach <sha>` → run suites → `git checkout main` → restore FU1 stash. No branch/worktree; main history unchanged.

| SHA | Label | m2-3 | m1 |
| --- | --- | --- | --- |
| `9e5da84c` | pre H4-R1 (H4-A0-FU1 tip) | **10 passed / 8 failed** | **179 PASS / 10 FAIL** |
| `850b5af0` | H4-R1 tip (pre FU1) | **10 passed / 8 failed** | **179 PASS / 10 FAIL** |
| FU1 working tree | after formal-pack + Catalog SSOT fix | **10 passed / 8 failed** | **179 PASS / 10 FAIL** |

**Identical failing case names across all three snapshots:**

m2-3 FAIL: `M2.3-01`, `M2.3-04`, `M2.3-06`, `M2.3-R2 Case B`, `M2.3-R2 Case C`, `M2.3-R2-FU Case B`, `M2.3-R2-FU2 Case A`, `M2.3-R2-FU2 Case B`.

m1 FAIL: `M1-02/03`, `M1-04`, `M1-06`, `M2.4-R1 Case H`, `M2.4-R2 Case A`, `M2.4-R2 Case F`, `M2.4-R2-FU3-E`, `M2.4-R2-FU4-C`, `M2.4-R2-FU4-T`, `M2.4-R2-FU9-B11`.

**Conclusion:** failures are **baseline-verified pre-existing** relative to H4-R1 and H4-R1-FU1 (same counts + same case ids). FU1 did **not** expand production scope to fix them.

## 9. H4-R2 leftover

- Accept / reject Topic Reassessment Proposal with user confirmation
- Controlled Blueprint rebuild (tags, topic DIRs, page_07) without silent expansion
- DIR reaggregation policy after topic change (H4-A0 B1)
- `last_sent_question` stale-authorization closure (H4-A0 B2)
- Do **not** conflate topic reassessment with `goal_change`

## Explicitly unchanged

Need SSOT · RealityFacts · H2 Path/Need auth · H3 soft-open / L1–L3 / INPUT 8 / `cq_fallback_*` · Primary model/provider/routing/tokens · Readiness/Freeze · DB / migrations · `public/sw.js` · no second LLM
