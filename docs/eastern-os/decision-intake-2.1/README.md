# Decision Intake 2.1 · Q&A Stage Architecture

| Field | Value |
|---|---|
| **Status** | Formal product + engineering contract |
| **Baseline** | `main` @ `f2657ca47cc89dbb9bc0f0bb54a1c608774c65a4` |
| **Scope** | Q&A-stage orchestration, Primary Q&A model, per-turn Personal Feature Analysis, UI/privacy |
| **Does not replace** | DI2.0 DC / Blueprint / DIR·DDR / RealityFacts / Gate / Readiness / Freeze / M3 report / eight-page delivery |

---

## 0. Why DI2.1

DI2.0 Phase 3 Q&A runtime settled into:

1. **Answer Interpretation** LLM call  
2. Code DC update  
3. **Understanding Response** LLM call (full chart + `personal_pattern_insight`)  

That coupling made chat replies wait on a second model, mixed metaphysics into the understanding panel, and made “personal insight” a cross-turn state object rather than a per-message artifact.

**DI2.1 upgrades only the Q&A collection + per-turn personal-feature mechanism.** It does **not** create a second Decision Context, a second reality-fact store, or a replacement for Freeze-bound M3 personal analysis / eight-page report tasks.

---

## 1. Package index (normative)

| Doc | Contract |
|---|---|
| [`TURN-ORCHESTRATION.md`](./TURN-ORCHESTRATION.md) | Dual-task parallel turn; Primary Q&A once; post-DC candidate revalidation; **dual SSE lifecycles** (Primary-complete ≠ reader-done); trigger scope |
| [`PRIMARY-QA-MODEL-CONTRACT.md`](./PRIMARY-QA-MODEL-CONTRACT.md) | Unified Primary Q&A I/O; no chart; no PPI; multilingual length; no hidden second call |
| [`PRIMARY-QA-JOINT-SCHEMA.md`](./PRIMARY-QA-JOINT-SCHEMA.md) | Audited field inventory for merged Answer Interpretation + Understanding output |
| [`DI21-B-IMPLEMENTATION-NOTES.md`](./DI21-B-IMPLEMENTATION-NOTES.md) | DI21-B route matrix, Primary call counts, post-DC revalidation, legacy inventory |
| [`PERSONAL-FEATURE-ANALYSIS.md`](./PERSONAL-FEATURE-ANALYSIS.md) | Luna Pro config closed; independent per-turn analysis; full chart; plain + basis; term SSOT; model vs code statuses; no DC writes |
| [`UI-AND-PRIVACY-CONTRACT.md`](./UI-AND-PRIVACY-CONTRACT.md) | Bubble corner states; `interrupted`; local side-store merge after Session snapshot; request filtering |
| [`ACCEPTANCE-CRITERIA.md`](./ACCEPTANCE-CRITERIA.md) | Runtime AC including SSE split, interrupt/merge, model-config, trigger scope |

**DI21-DOC-FU1** closed async lifecycle + analysis execution contracts on top of the initial package (parent `30f4bd03`).

DI2.0 Phase 3 Q&A orchestration docs carry a **superseded** banner pointing here. Non-replaced DI2.0 authority remains binding.

---

## 2. Seven non-negotiable product rules

1. **Chat body sole owner** — Only Primary Q&A generates user-visible chat text. Personal analysis never edits chat body.  
2. **Personal analysis default-hidden** — No default title, card, summary, or extra block under the bubble.  
3. **Lightweight status** — Pending: `正在生成个人特征分析...` (locale variants) with light ellipsis motion; done: `点击查看个人特征分析`; expand only on click.  
4. **Per-turn independence** — New `analysis_id` / `source_turn_id` each turn; no reuse of prior analysis text via hash+question cache.  
5. **Full chart, model-owned relevance** — Full BaZi `structured` + effective Ziwei (`resolveEffectiveQaChartModules`); code does not pre-filter traits.  
6. **Evidence layer = report metaphysics discipline** — Plain vernacular + professional `basis_text`; terms via existing POJU_TERMS / mark / Glossary renderers; **no** third LLM polish call.  
7. **Zero decision write authority** — Analysis is display-only; never mutates DC, Blueprint, UnderstandingState (as live conclusion), DIR/DDR, progress, Readiness, Gate, Freeze, or report delivery.

---

## 3. Target user experience (acceptance definition)

**Primary Q&A:** one model call understands the user, replies naturally, collects decision information, and proposes next-question preferences. Chat shows as soon as Primary Q&A + CAS succeed.

**Personal Feature Analysis:** one independent parallel model call with the full local chart. Produces vernacular reading + professional basis for **this** turn only. Completes into the matching assistant bubble’s corner; user opens it deliberately.

**Strict separation:** Primary Q&A never needs the chart. Personal analysis never owns reality facts or investigation control.

---

## 4. Implementation units (code phases — after this docs commit)

| Unit | Focus |
|---|---|
| **DI21-DOC** | Initial package (`30f4bd03`) |
| **DI21-DOC-FU1** | Async lifecycle / Luna config / interrupt / local merge / status ownership (this follow-up) |
| **DI21-A** | Primary Q&A joint output; remove chart/PPI from Understanding path; kill dual call — **only after FU1 review PASS** |
| **DI21-B** | Wire into `adaptive-turn`; DC update; post-update candidate pick; special flows |
| **DI21-C** | `qa-personal-feature-analysis` service + term mark (no extra LLM) |
| **DI21-D** | Parallel start; SSE `complete` before analysis; client reader continues |
| **DI21-E** | MessageBubble UI + IndexedDB binding + strip analysis from outbound history |

---

## 5. Hard engineering constraints (carry into every unit)

- Work on `main` only; no branch / worktree; no force push; one unit → tests → commit → push.  
- Never modify `public/sw.js`.  
- Never change model / Provider / effort / routing / endpoints (`openai/gpt-6-luna-pro` / existing Azure·OpenAI High effort as currently configured — **do not retune**).  
- No silent truncation of history, DC, or local chart.  
- Personal analysis results stay off cloud Session/Redis/DB/Inngest/report stores.  
- Tests must distinguish **executed** results vs code review only; never fake PASS.
