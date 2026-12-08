# DI21-G-R1 Implementation Notes

**Task:** Targeted repair after independent review of DI21-G Tip `8ead9451`.  
**Not a redesign** of DI21-G / DI2.1. Four targets only.

| Item | SHA |
| --- | --- |
| Start HEAD | `8ead945121e93621ba7ff2d9c31381f957cc6941` |
| Implementation | `a0652fc98de9a9773eaa9e30364f56049e33c8c2` |
| Test | `b2c5be52db1bf5720d7d192f917963e8c57b5f56` |
| Docs | `bee449251bbb33a89cc6efee9105c0192453dabd` |
| Final Tip | `15eaf92b9a54621faadd7eb8f1882d2658514d82` (actual main HEAD; was mis-documented as `e8356715`) |
| Parent chain | `8ead9451` → `a0652fc9` → `b2c5be52` → `bee44925` → `d5f1d4a0` → `23b78b4d` → `e8356715` → `15eaf92b` |
| Diff note | GitHub Compare `8ead9451...15eaf92b` = **14 files, +800 / −63** (receipt −109 was wrong) |

## 1. G1 — Professional service boundaries

Restored the missing professional-boundary clause from historical persona
`ed4ec0fde5e58e0bb03c8b4d32f5162a199bf134` into
`lib/llm/prompts/eastern-os-core-persona.ts` (shared SSOT):

- Not a substitute for psychotherapy / mental-health professional care.
- Not a substitute for legal professional services.
- Not a substitute for medical diagnosis or treatment.
- Not a substitute for financial professional services.
- Must not pose as a licensed professional or give over-certain conclusions
  outside capability in high-risk domains.

Primary and PFA continue to embed the **same** `EASTERN_OS_CORE_PERSONA` string.
No per-turn mechanical disclaimer broadcast; no restored ZH character floors;
duty split unchanged.

## 2. G2 — Ask-auth failure: Session + Understanding consistency

New helper: `lib/poju/decision-intake/invalidate-unauthorized-ask-plan.ts`
→ `buildAskAuthorizationRejectedResult`.

On formal ask authorization failure (preference / candidate / scope / budget /
illegal paths that keep a validated Primary reply):

| Field | Behavior |
| --- | --- |
| `model_response_text` / `suggested_replies` | Kept when independently validated |
| `understanding` + `session.decision_understanding` | Keep Primary-updated Understanding |
| `plan` / `authorized_question` | Forced `null` |
| `session.adaptive_ask_plan` | Cleared **only if** `plan_id` matches rejected plan |
| `next_question_plan` | Cleared **only if** `plan_id` matches rejected plan |
| Other pending control / resolution plans | Untouched when `plan_id` differs |
| `outcome` | `ask_authorization_rejected` (not `understanding_model_failed`) |
| `primary_partial` | Audit enums for model / natural / understanding / prefs / formal_ask |

`collecting-dc-turn.ts` maps `ask_authorization_rejected` explicitly and does
**not** run `resolveEffectiveAskPlan` recovery for that outcome (prevents
reviving a just-rejected plan). `agent.ts` already persists
`adaptive_ask_plan: null` when no authorized ask is shown.

### Blocking unauthorized plan revival

After rejection, matching Session plan slots are null. Next turn
`resolveEffectiveAskPlan()` has no matching `adaptive_ask_plan` /
`next_question_plan` to restore. Covered by
`scripts/test-di21-g-r1-ask-auth-session.ts` scenarios A–D.

## 3. G2 — Response independence + partial status

`primary-qa-model.ts`:

- Removed parse-time stripping of `question_preferences[0].question_text` from
  `response_text`.
- Added `validatePrimaryNaturalResponse()` (trim/length, reject JSON / fences /
  internal markers / prompt-leak style text). Length ≥ 8 alone is **not**
  claimed as full expression-contract validation.
- Salvage of natural reply on structural failure only when that validator
  passes; Understanding / prefs / formal ask remain separately failed.

Partial audit lives on `AdaptiveTurnResult.primary_partial` and message meta
`di2_primary_partial` (enums only; no chart/PFA bodies).

## 4. G3 — Evidence repeat terms stay interactive

`GlossaryText` / `MarkedInline`:

- `layer="evidence"` → `suppressRepeatMarks=false` (repeat term IDs still
  produce TermMark).
- `legacy` / `body` keep prior global dedupe + density caps.

Tests in `scripts/test-di21-g-pfa-evidence-terms.ts` SSR-render real
`<RichReadingText layer="evidence" />` (multi-paragraph, repeats, >2 marks,
unknown id, peel clusters). Legacy cap still asserted.

### SSR vs browser

- **Verified:** SSR interactive nodes (`role="button"`), no raw `⟦t:⟧`, SSOT
  soft labels / definitions, repeat IDs remain buttons.
- **Not verified this round:** real browser hover/click/keyboard/portal E2E
  (Playwright not exercised here). Do **not** treat SSR node presence as
  production hover PASS.

## 5. Privacy / model routing

Unchanged: PFA local IndexedDB only; Primary no chart; one Primary + one PFA
call; no third LLM; `openai/gpt-6-luna-pro` / Provider / High / timeouts /
tokens untouched; no `public/sw.js`; no Supabase migration.

## 6. Tests run (this tip)

| Script | Result |
| --- | --- |
| `test-di21-g-core-persona` | PASS |
| `test-di21-g-primary-reply-decouple` (+ J/K/L) | PASS |
| `test-di21-g-r1-ask-auth-session` | PASS |
| `test-di21-g-pfa-evidence-terms` (RichReadingText SSR) | PASS |
| `test-di21-b-fu4-authorized-ask-bubble` | PASS |
| `test-di21-b-fu6-single-ask-primary` | PASS |
| `test-di21-b-adaptive-turn-integration` | PASS |
| `test-di21-c-personal-feature-analysis` | PASS |
| `test-di21-d-parallel-sse-lifecycle` | PASS |
| `test-di21-e-fu6-household-bound-recovery` | PASS |
| `tsc --noEmit` | PASS |
| `pnpm run build` | PASS |

Independent review required before any production PASS claim.
