# DI2 — 命盘未就绪隔离 + 本地性能审计

Date: 2026-12-02  
Follow-up timing fix parent: `1b221b722a9b73c9103afb2fd8180cdb0c831b95`  
Original Part A/B parent: `83856b16c1b20248d6371dd99eb9c227a782aa02`  
Scope: Part A prompt isolation + Part B timing/audit + ALS timing reliability fix. No DI2/report architecture rewrite. `public/sw.js` untouched.

## Part A — 命盘未就绪时隔离模型输入

### Change

`personalProfileContextForPrompt()` when `personalization_incomplete === true`:

- `structured: null`
- `ziwei_closed_set: null`
- metadata only: birth submitted / analysis not ready / gate_note
- existing post-model force: `personal_pattern_insight = { status: "none", insights: [] }` retained
- Luna Pro call still proceeds (no `profile_incomplete` hard-fail)

### Tests (mock fetch, no live OpenRouter)

```
pnpm test:di2-luna-pro-runtime-call-chain  → 10 passed, 0 failed
pnpm test:qa-gpt-luna-production-repair    → 20 passed, 0 failed
pnpm exec tsc --noEmit                     → exit 0
```

Call-chain case `personalization_incomplete still calls Luna; PPI forced none` now also parses the unescaped `personal_profile` JSON from the Responses user payload and asserts:

- `structured === null`
- `ziwei_closed_set === null`
- model may return PPI `available`; code still clears to `none`

## Part B — 本地性能审计（mock；无真实 OpenRouter）

### Instrumentation added (non-sensitive)

- `lib/poju/perf/turn-timing.ts` — turn marks/spans; never logs user text / birth / chart / keys
- Wired in:
  - `session-authority/chat.ts` — turn start / handle_user_message / finish
  - `qa-gpt-luna/call-json.ts` — `luna_pro_request`, TTFE/TTFT notes
  - `personal-profile-context.ts` — ensure_matrix / bazi_local_rebuild / build_personal_profile_context / ziwei_fact_pack

Production logs emit `event:"poju_turn_timing"` with span ms only. Live Luna TTFE/TTFT require a user-authorized turn.

### Local measurements (`pnpm audit:di2-turn-local-perf`)

| Scenario | avg ms | Condition |
|---|---:|---|
| incomplete birth-flag only `buildPersonalProfileContext` | 0.3 | personalization_incomplete, no matrix |
| `ensureMatrixPayloadOnSession` BaZi rebuild | 8.4 | matrix.structured missing, birth present |
| `buildPersonalProfileContext` with matrix, unbound | 98.6 first / 90.5 repeat | ready chart; `personal_analysis_profile` absent |
| same after binding persisted on session | 0.9 | ready chart; binding present |

Incomplete sessions are **not** the local CPU hot path. Ready sessions that lack a persisted `personal_analysis_profile` re-run Ziwei fact-pack via `bindPersonalAnalysisProfile` every call (~90ms).

### Frontend checklist (code inspection; not browser-timed this turn)

| Check | Finding |
|---|---|
| Click → Network start | Client send path is standard fetch/SSE; no measured click delay this turn |
| Request → first SSE | Dominated by Luna High reasoning; server now records `luna_pro_ttfe_ms` when live |
| First visible → complete reply | Understanding waits for full JSON; reasoning-summary SSE can stream earlier when ALS active |
| Understanding box rebuild | `DecisionUnderstandingPanel` re-projects from `session.decision_understanding` on session replace — expected; no separate polling loop found for the box itself |
| Duplicate requests | Authoritative chat is single POST per send; cancel via AbortSignal |
| Bundle / hydration | Not re-measured this turn — out of local mock scope |

## Top 3 performance issues (by impact)

### 1. Luna Pro High wall-clock (dominant; live-only)

| Field | Value |
|---|---|
| 实际瓶颈 | `callQaGptLunaJson` → OpenRouter Responses `openai/gpt-6-luna-pro` High |
| 耗时 | Not locally measured (policy: no self-initiated live OpenRouter). Instrumentation records `luna_pro_request` / `luna_pro_ttfe_ms` / `luna_pro_ttft_ms` on real turns |
| 发生条件 | Every DI2 understanding + answer-interpretation turn |
| 影响 | Click → first token / whole-turn latency |
| 修复建议 | Do **not** change model/provider this phase. Use production `poju_turn_timing` + OpenRouter logs to quantify; only then consider effort/timeout product tradeoffs |
| 风险 | Changing model/effort touches product quality |

### 2. Ziwei fact-pack recomputed when binding not on session (~90ms/turn)

| Field | Value |
|---|---|
| 实际瓶颈 | `bindPersonalAnalysisProfile` → `buildZiweiFactPack` / `formatZiweiClosedSetForPrompt` (`personal-analysis-profile.ts`); also fallback in `buildPersonalProfileContext` |
| 耗时 | ~90–99ms unbound; **0.9ms** after `personal_analysis_profile` is present |
| 发生条件 | Ready matrix session without persisted binding; multi-turn if CAS drops binding |
| 影响 | Adds ~90ms CPU before Luna on affected turns (smaller than model wait, but real and avoidable) |
| 修复建议 | Minimal: ensure adaptive-turn’s bound `personal_analysis_profile` always survives session CAS; optionally skip re-bind when hash/birth unchanged. **Do not** introduce a new cache framework |
| 风险 | Must preserve Session consistency / Never Stored boundaries |

### 3. Cold BaZi matrix rebuild (~8ms)

| Field | Value |
|---|---|
| 实际瓶颈 | `ensureMatrixPayloadOnSession` → `buildMatrixPayloadFromProfile` |
| 耗时 | ~8.4ms avg |
| 发生条件 | First turn / session with birth but empty `matrix_payload.structured` |
| 影响 | Minor additive latency on cold sessions |
| 修复建议 | Keep current rebuild; ensure successful matrix is CAS-persisted so later turns skip. No new cache layer |
| 风险 | Low if persistence already correct |

## Explicit non-goals this phase

- No mass deletion / repo cleanup
- No model/provider/effort change
- No DI2 business-flow or eight-page report architecture change
- No new cache / state framework
- No `public/sw.js` edits
