# DI21 P2 — Primary / PFA Prompt Separation · Delivery Receipt

## Status

**Offline code-layer PASS.** Awaiting independent review.

Stopped after P2. Did not start P3 (`basis_text` terminology) or P4 (Primary USER compaction).

## Git

| Item | SHA |
|---|---|
| Baseline `origin/main` | `b7afd82a2a14de2d9fa268b697625f615de2c391` |
| Implementation commit | `363a514b59426983e67ef619b5d37e8968beebf0` |
| Final `origin/main` | `09e984fdb0e7a3e49f3297180be149f696074858` |

## Changed files (this delivery only)

| Path | Role |
|---|---|
| `lib/llm/prompts/eastern-os-core-persona.ts` | Split into role-neutral shared + Primary foundation + PFA foundation; retain `EASTERN_KNOWLEDGE` for PFA only |
| `lib/poju/decision-intake/primary-qa-developer-prompt.ts` | `buildPrimaryQaDeveloperPrompt(locale)`; Primary foundation; locale line; no PFA knowledge corpus |
| `lib/poju/decision-intake/primary-qa-model.ts` | Production invoke uses locale-assembled `payloadBuild.developerPrompt` |
| `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts` | Assembles from `EASTERN_OS_PFA_PERSONA_FOUNDATION` |
| `lib/poju/decision-intake/index.ts` | Export `buildPrimaryQaDeveloperPrompt` |
| `scripts/test-di21-p2-primary-pfa-prompt-separation.ts` | Assembled-string separation suite |
| `scripts/test-di21-g-core-persona.ts` | Updated for role-separated foundations |
| `scripts/test-di21-h-h5-r1-pending-control-primary.ts` | Locale assembly assert + fixture replies |
| `scripts/test-di21-h-h5-r2-pending-answer-primary.ts` | Fixture replies for parse soft-error order |
| `scripts/test-di21-h-h2-report-need-contract.ts` | Fixture replies for parse soft-error order |
| `docs/eastern-os/decision-intake-2.1/DI21-P2-PRIMARY-PFA-PROMPT-SEPARATION-DELIVERY-RECEIPT.md` | This receipt |

`public/sw.js` unchanged: `37c5141667e127bee1bc17ed424643f6d6791827`

## Before / after prompt dependency graph

### Before (contaminated)

```
EASTERN_OS_CORE_PERSONA
  ├─ PRODUCT_IDENTITY
  ├─ PRODUCT_MISSION
  ├─ EASTERN_KNOWLEDGE          ← full PFA corpus
  ├─ MODERN_KNOWLEDGE
  ├─ INTEGRATED_REASONING
  ├─ ADVISOR_PERSONALITY
  ├─ EPISTEMIC_BOUNDARIES
  └─ CONVERSATION_PRINCIPLES
        │
        ├─► PRIMARY_QA_DEVELOPER_PROMPT (module const, expression contract frozen locale:"zh")
        └─► buildQaPersonalFeatureAnalysisDeveloperPrompt(locale)
```

Production Primary invoke: `system: PRIMARY_QA_DEVELOPER_PROMPT` (zh-frozen constant).

### After (separated)

```
EASTERN_OS_ROLE_NEUTRAL_SHARED_P2
  ├─ PRODUCT_IDENTITY
  ├─ MODERN_KNOWLEDGE
  ├─ ADVISOR_PERSONALITY
  └─ CONVERSATION_PRINCIPLES

EASTERN_OS_PRIMARY_PERSONA_FOUNDATION_P2
  ├─ ROLE_NEUTRAL_SHARED
  ├─ PRODUCT_MISSION
  ├─ PRIMARY integrated reasoning (no chart)
  ├─ PRIMARY epistemic boundaries
  └─ PRIMARY_CHART_ANALYSIS_PROHIBITION
        │
        └─► buildPrimaryQaDeveloperPrompt(locale)
              + Agent work protocol + Primary contracts
              + locale line + collecting expression contract
              └─► primary-qa-model system message (per-turn locale)

EASTERN_OS_PFA_PERSONA_FOUNDATION_P2
  ├─ ROLE_NEUTRAL_SHARED
  ├─ PRODUCT_MISSION
  ├─ EASTERN_KNOWLEDGE            ← full corpus retained
  ├─ INTEGRATED_REASONING (chart-aware)
  └─ EPISTEMIC_BOUNDARIES (PFA)
        │
        └─► buildQaPersonalFeatureAnalysisDeveloperPrompt(locale)
              + PFA mission / methodology / schema
              + locale expression contract
```

### Role-neutral shared — why each section qualifies

| Section | Why role-neutral |
|---|---|
| `PRODUCT_IDENTITY` | Product naming + professional service boundaries for both roles |
| `MODERN_KNOWLEDGE` | Supporting science; no chart methodology |
| `ADVISOR_PERSONALITY` | Communication stance shared by Eastern OS advisors |
| `CONVERSATION_PRINCIPLES` | Dialogue quality without task schema |

Does **not** include `EASTERN_KNOWLEDGE` or Primary Agent investigation protocol.

## Production assembly functions tested

| Role | Function | Call site |
|---|---|---|
| Primary | `buildPrimaryQaDeveloperPrompt(locale)` | `buildPrimaryUserPayload` → Luna `system` via `payloadBuild.developerPrompt` |
| PFA | `buildQaPersonalFeatureAnalysisDeveloperPrompt(locale)` | `qa-personal-feature-analysis.ts` (unchanged call path) |

Offline audits may still import `PRIMARY_QA_DEVELOPER_PROMPT` / `QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT` as zh defaults of the same builders.

## Evidence — Primary excludes PFA knowledge corpus

Assembled Primary (`buildPrimaryQaDeveloperPrompt`) does **not** contain:

- `EASTERN_KNOWLEDGE_SECTION_MARKER` (`## EASTERN_KNOWLEDGE · 东方传统专业知识（硬）`)
- `EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE` block
- `EASTERN_OS_PFA_PERSONA_FOUNDATION_MARKER`
- PFA-only section headers (`### 八字命理与个人结构分析`, `### 紫微斗数`, ten-gods/pattern methodology paragraphs)

Primary **does** contain:

- `PRIMARY_PERSONA_FOUNDATION_P2`
- `PRIMARY_CHART_ANALYSIS_PROHIBITION`
- `PRIMARY_AGENT_WORK_PROTOCOL_H5_R1` (+ R2/R3)
- Decision-investigation mission + authorization boundaries
- Locale line: `本会话输出语言 / locale = <loc>`

## Evidence — PFA retains full Eastern knowledge

Assembled PFA retains:

- Full `EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE` (BaZi, stems/branches, yin-yang, WuXing, Ten Gods, hidden stems/structure, GeJu, YongShen, DaYun, Ziwei, related Eastern knowledge)
- Analysis methodology, evidence grounding, `source_fields`
- Output schema (`available` \| `none`, `plain_analysis`, `basis_text`)
- Own locale line (`USER.language / turn locale = <loc>`)
- Does **not** contain Primary Agent protocol markers / investigation_path / pending_*_resolution workflow

## Locale assembly

- Primary expression contract is no longer frozen at module init to `locale: "zh"`.
- `buildPrimaryQaDeveloperPrompt("zh"|"en"|"es"|"fr"|"de")` embeds the requested locale.
- Collecting expression mapping table remains empty by design (preset `collecting: []`); locale differentiation is via the explicit Primary locale section (and PFA language line).
- Proven by `test-di21-p2-primary-pfa-prompt-separation.ts` and updated `test-di21-g-core-persona.ts`.

## Validation (offline only — no Live Model / provider calls)

| Check | Result |
|---|---|
| `pnpm exec tsx scripts/test-di21-p2-primary-pfa-prompt-separation.ts` | 19 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-g-core-persona.ts` | 15 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-primary-qa-single-call.ts` | ok |
| `pnpm exec tsx scripts/test-di21-h-h5-r1-pending-control-primary.ts` | 11 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-h-h5-r2-pending-answer-primary.ts` | 19 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-h-h2-report-need-contract.ts` | 33 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-h-h5-r3-intake-topic-clarification.ts` | 14 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-h-h5-r3-fu1-catalog-conflict-primary.ts` | 13 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-live-failure-repair-offline.ts` | 21 passed, 0 failed |
| `pnpm exec tsc --noEmit` | PASS |
| `pnpm run build` | PASS (then restored `public/sw.js`) |
| `git diff --check` | PASS (no whitespace errors on P2 files) |
| `public/sw.js` SHA | `37c5141667e127bee1bc17ed424643f6d6791827` |

## Scope confirmations

- No Live Model or provider call.
- P1 salvage / transcript behavior not modified in this delivery.
- Primary USER construction / compaction not changed (P4 out of scope).
- PFA `basis_text` terminology / marking / schema / methodology meaning not changed (P3 out of scope).
- No RealityFacts / readiness / report delivery / authorization architecture changes.
- No multilingual negation wordlists; no regex intent routing.
