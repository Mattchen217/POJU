# DI21 P2 / P2-FU1 — Primary / PFA Prompt Separation · Delivery Receipt

## Status

**P2-FU1 offline code-layer PASS.** Awaiting independent review.

Stopped after P2-FU1. Did not start P3 (`basis_text` terminology) or P4 (Primary USER compaction).

## Git

| Item | SHA |
|---|---|
| Original P2 baseline | `b7afd82a2a14de2d9fa268b697625f615de2c391` |
| P2 implementation | `363a514b59426983e67ef619b5d37e8968beebf0` |
| P2-FU1 baseline (`origin/main` at FU1 start) | `589da84e96705990265e022c4a7f7a863cf2c7a4` |
| P2-FU1 implementation | `58e1922ea09a738cd704fcac95f5aa05c28865a8` |
| Final `origin/main` | `58e1922ea09a738cd704fcac95f5aa05c28865a8` |

> A commit cannot contain its own SHA. The Final row names the P2-FU1 delivery tip at push time (`58e1922e…`). Any later docs-only annotation tip is reported in the chat delivery note; `git rev-parse origin/main` remains authoritative.

## Changed files

### P2 (knowledge corpus separation)

| Path | Role |
|---|---|
| `lib/llm/prompts/eastern-os-core-persona.ts` | Role-neutral shared + Primary / PFA foundations; `EASTERN_KNOWLEDGE` PFA-only |
| `lib/poju/decision-intake/primary-qa-developer-prompt.ts` | `buildPrimaryQaDeveloperPrompt(locale)` |
| `lib/poju/decision-intake/primary-qa-model.ts` | Per-turn locale-assembled system prompt |
| `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts` | PFA foundation assembly |
| `lib/poju/decision-intake/index.ts` | Export builder |
| `scripts/test-di21-p2-primary-pfa-prompt-separation.ts` | Assembled-string isolation suite |
| `scripts/test-di21-g-core-persona.ts` | Role-separated foundation audits |
| Related H2 / H5-R1 / H5-R2 fixture reply fixes | Soft preference_error order |

### P2-FU1 (mission / responsibility separation)

| Path | Role |
|---|---|
| `lib/llm/prompts/eastern-os-core-persona.ts` | Split `PRODUCT_MISSION`; rewrite shared `ADVISOR_PERSONALITY` / soften `CONVERSATION_PRINCIPLES`; no combined mission in either foundation |
| `scripts/test-di21-p2-primary-pfa-prompt-separation.ts` | Mission isolation + legacy contamination + no production CORE import |
| `scripts/test-di21-g-core-persona.ts` | FU1 mission marker assertions |
| This receipt | Correct final SHA trail + FU1 graph |

`public/sw.js` unchanged: `37c5141667e127bee1bc17ed424643f6d6791827`

## Mission section names (P2-FU1)

| Role | Constant | Marker |
|---|---|---|
| Primary | `EASTERN_OS_PRIMARY_PRODUCT_MISSION` | `PRIMARY_PRODUCT_MISSION_P2_FU1` |
| PFA | `EASTERN_OS_PFA_PRODUCT_MISSION` | `PFA_PRODUCT_MISSION_P2_FU1` |
| Legacy combined (offline only) | `EASTERN_OS_CORE_PERSONA_PRODUCT_MISSION` | not used in production assembly |

Contamination phrase banned from both production prompts:

`EASTERN_OS_LEGACY_COMBINED_MISSION_CONTAMINATION` =
`综合用户的真实处境、个人特征、现实经历、目标、资源、环境与决策限制`

## Before / after prompt dependency graph

### P2 (knowledge split — still had combined mission)

```
ROLE_NEUTRAL_SHARED
  + SHARED PRODUCT_MISSION (combined · contaminated)
  + role-specific reasoning / epistemic
  + EASTERN_KNOWLEDGE (PFA only)
```

### P2-FU1 (mission split)

```
EASTERN_OS_ROLE_NEUTRAL_SHARED_P2
  ├─ PRODUCT_IDENTITY          (product naming + service boundaries)
  ├─ MODERN_KNOWLEDGE          (supporting science; no chart methodology)
  ├─ ADVISOR_PERSONALITY       (style; does NOT claim full metaphysical corpus)
  └─ CONVERSATION_PRINCIPLES   (dialogue quality; no task schema)
        │
        ├─► PRIMARY_PERSONA_FOUNDATION_P2
        │     + PRIMARY_PRODUCT_MISSION_P2_FU1
        │     + Primary integrated reasoning
        │     + Primary epistemic
        │     + PRIMARY_CHART_ANALYSIS_PROHIBITION
        │     └─► buildPrimaryQaDeveloperPrompt(locale)
        │
        └─► PFA_PERSONA_FOUNDATION_P2
              + PFA_PRODUCT_MISSION_P2_FU1
              + EASTERN_KNOWLEDGE (full corpus)
              + PFA integrated reasoning
              + PFA epistemic
              └─► buildQaPersonalFeatureAnalysisDeveloperPrompt(locale)

EASTERN_OS_CORE_PERSONA (deprecated) — offline audit only; not imported by production builders.
```

### Role-neutral shared — why each section qualifies (FU1)

| Section | Why role-neutral |
|---|---|
| `PRODUCT_IDENTITY` | Product naming + professional service boundaries; does not assign chart analysis or investigation-path duties |
| `MODERN_KNOWLEDGE` | Supporting science without chart methodology or investigation workflow |
| `ADVISOR_PERSONALITY` | Communication stance; explicitly states product Eastern positioning ≠ this role holding full chart-analysis capability |
| `CONVERSATION_PRINCIPLES` | Dialogue quality without Need selection / formal questions / chart analysis |

Does **not** include: any `PRODUCT_MISSION`, `EASTERN_KNOWLEDGE`, or Primary Agent protocol.

## Production assembly functions tested

| Role | Function |
|---|---|
| Primary | `buildPrimaryQaDeveloperPrompt(locale)` → `primary-qa-model` `payloadBuild.developerPrompt` |
| PFA | `buildQaPersonalFeatureAnalysisDeveloperPrompt(locale)` |

## Validation (offline only — no Live Model / provider calls)

| Check | Result |
|---|---|
| `pnpm exec tsx scripts/test-di21-p2-primary-pfa-prompt-separation.ts` | 20 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-g-core-persona.ts` | 16 passed, 0 failed |
| `pnpm exec tsx scripts/test-di21-primary-qa-single-call.ts` | ok |
| `pnpm exec tsx scripts/test-di21-live-failure-repair-offline.ts` | 21 passed, 0 failed |
| `pnpm exec tsc --noEmit` | PASS |
| `pnpm run build` | PASS (sw.js restored) |
| `git diff --check` | PASS |
| `public/sw.js` SHA | `37c5141667e127bee1bc17ed424643f6d6791827` |

## Scope confirmations

- No Live Model or provider call.
- P1 salvage / transcript behavior not modified.
- Primary USER construction / compaction not changed.
- PFA methodology / `basis_text` / schema not changed.
- No P3 / P4 work started.
