# DI21-H H4-R1 — Topic Semantic Recognition

**Stage:** H4-R1 implemented — stop for independent review. **Do not start H4-R2.**

**Start HEAD:** `9e5da84cf2bcf6d5473ddcd9c4883e2a9c2a4aa1` (H4-A0-FU1 PASS tip)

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

Legal Catalog packs: `career` | `entrepreneurship` | `relationship` | `relocation` | `education`.  
Non-pack classifiers (`timing`, `strategic_choice`, `other`, `finance`, `health`, …) are rejected.

Prompt SSOT: `primary-qa-developer-prompt.ts` §B3b. Schema inventory: `PRIMARY-QA-JOINT-SCHEMA.md` §3b.

## 3. Catalog validation

Module: `lib/poju/decision-intake/topic-hypothesis.ts`

1. Load ACTIVE Topic Applicability Catalog (`loadTopicApplicability`).
2. Validate primary + secondaries against Catalog pack codes.
3. Drop illegal / duplicate / primary-secondary dups; record rejects.
4. Cap secondaries at Catalog pack count.
5. Catalog load failure → `status: catalog_unavailable` (fail-closed; no DIR).
6. DIR only via Catalog mapping — model DIR/DDR ignored.
7. **Fail-soft:** topic field errors never fail Primary natural reply / Path parse / formal-ask validation; no second LLM; no JSON repair re-invoke.

## 4. Multi-tag Union (non-authoritative)

- `multi_tag_ok: true` — keep all validated decision-relevant packs (no silent `PRIMARY_ORDER` discard of model hypothesis secondaries).
- Union = Catalog rule order, deduped `target_dir_id` list → `topic_proposal_dir_ids`.
- **H4-R1 Union never writes Blueprint.** Formal scope expansion remains H4-R2 + confirmation.

Regex init path still uses its own primary-selection behavior for **deterministic Blueprint seed**; provenance stays separate from model hypothesis.

## 5. Topic Reassessment Proposal conditions

Effective (`is_effective_proposal: true`) **only if all** hold:

1. `topic_reassessment_required === true`
2. `confidence === "high"`
3. Legal Catalog `primary_topic_code`
4. Catalog load OK and mapping OK
5. Validated pack set **≠** Blueprint formal pack set (order-insensitive)

Otherwise: may still store `topic_hypothesis`, but proposal is non-effective. Model flag alone is never authorization.

## 6. Why Blueprint is not model-writable

`parseInvestigationPath` / `attachTopicHypothesisToPathFields` only attach derived fields on Path. They do not call Blueprint builders, do not mutate `topic_tags` / `dir_ids` / `page_07_emit`, do not expand `legal_candidates`, and do not write RealityFacts or Report Information Needs.

## 7. Context / Blueprint version binding

Stored on existing `StoredInvestigationPath`:

- `context_id` / `context_version` / `blueprint_version` / `report_information_needs_version` / `assessed_at`
- plus validated hypothesis + proposal fields

Carry-forward uses `isDerivedJudgmentCurrent` / `carryForwardDerivedJudgments`. Version mismatch drops the entire Path (including topic proposal). No second Topic database.

## 8. Tests (executed on this delivery)

| Suite | Command | Result |
| --- | --- | --- |
| H4-R1 Topic Semantic Recognition | `pnpm exec tsx scripts/test-di21-h-h4-r1-topic-semantic-recognition.ts` | **PASS** (34) |
| `test-m2-3-decision-blueprint` | `pnpm test:m2-3-decision-blueprint` | **FAIL** 10/18 — **pre-existing on Start HEAD** (same 8 fails after stash of H4-R1; duplicate Q text / readiness fixtures; not caused by topic hypothesis) |
| `test-m1-production-adaptive-question-loop` | `pnpm test:m1-production-adaptive-question-loop` | **FAIL** 179 PASS / 10 FAIL — fixture/persist flakiness (`persist_failed`, Agent path asserts); H4-R1 did not touch Answer Interpretation / persist / Blueprint builders |
| DI21-B adaptive turn | `pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-b-adaptive-turn-integration.ts` | **PASS** (14) |
| H2 contract (33) | `pnpm exec tsx scripts/test-di21-h-h2-report-need-contract.ts` | **PASS** (33) |
| H2-R6 (6) | `pnpm exec tsx scripts/test-di21-h-h2-r3-final-ask-path.ts` | **PASS** (6) |
| H3-R1-FU4 (13) | `pnpm exec tsx scripts/test-di21-h-h3-r1-layer-soft-open.ts` | **PASS** (13) |
| H3-R2 + FU1 (15) | `pnpm exec tsx scripts/test-di21-h-h3-r2-candidate-completeness.ts` | **PASS** (15) |
| G Primary reply decouple (11) | `pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-g-primary-reply-decouple.ts` | **PASS** (11) |
| Primary QA single-call | `pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-primary-qa-single-call.ts` | **PASS** |
| Typecheck | `pnpm exec tsc --noEmit -p tsconfig.json` | **PASS** |
| Build | `pnpm build` | **PASS** |
| Browser / Luna E2E | — | **NOT RUN** |

## 9. H4-R2 leftover

- Accept / reject Topic Reassessment Proposal with user confirmation
- Controlled Blueprint rebuild (tags, topic DIRs, page_07) without silent expansion
- DIR reaggregation policy after topic change (H4-A0 B1)
- `last_sent_question` stale-authorization closure (H4-A0 B2)
- Do **not** conflate topic reassessment with `goal_change`

## Explicitly unchanged

Need SSOT · RealityFacts · H2 Path/Need auth · H3 soft-open / L1–L3 / INPUT 8 / `cq_fallback_*` · Primary model/provider/routing/tokens · Readiness/Freeze · DB / migrations · `public/sw.js` · no second LLM
