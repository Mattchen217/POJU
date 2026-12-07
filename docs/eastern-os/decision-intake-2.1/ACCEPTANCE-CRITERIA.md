# DI2.1 · Acceptance Criteria

| Field | Value |
|---|---|
| **Normative** | Yes |
| **Pass rule** | Each AC marked PASS only after **executed** evidence; otherwise NOT RUN / FAIL |
| **Baseline for start** | `f2657ca47cc89dbb9bc0f0bb54a1c608774c65a4` |

---

## A. Call counts

| ID | Criterion |
|---|---|
| A1 | In-scope user turn → Primary Q&A generation invoke **exactly once** |
| A2 | In-scope + usable chart → Personal Feature Analysis generation invoke **exactly once** |
| A3 | A1 and A2 **start in parallel** (timeline evidence) |
| A4 | No usable chart → Primary once; analysis **not** invoked (code `unavailable`) |
| A5 | Primary JSON/schema fail → **no** automatic second Primary generation |
| A6 | No Answer Interpretation + Understanding Response dual call on DI2.1 path |
| A7 | No third “locale polish” LLM for analysis terms |
| A8 | No legacy Q&A PPI generation path active for DI2.1 turns |
| A9 | Successful DI2.1 path does not call generic Chat LLM |
| A10 | Analysis uses `openai/gpt-6-luna-pro` via existing Luna Pro Responses JSON path — **not** M3 `main_delivery` model routing |
| A11 | Analysis does not retune Provider / effort / endpoints; no alternate-model fallback |
| A12 | Analysis reasoning summary never merges into Primary chat live summary |
| A13 | Out-of-scope system/control turns (no normal Primary reply) do **not** invoke analysis |
| A14 | Explicit analysis retry invokes analysis once with new `attempt_id`; Primary invoke count stays 0 |

---

## B. Full chart

| ID | Criterion |
|---|---|
| B1 | Full `structured` reaches analysis model |
| B2 | Full effective `ziwei_closed_set` reaches analysis model |
| B3 | Fallback Ziwei reaches analysis model |
| B4 | Fallback Ziwei participates in that turn’s effective fingerprint |
| B5 | Model (not code) chooses relevance inside the full chart |
| B6 | Code does not pre-filter metaphysics fields as sole feed |
| B7 | Invented `source_fields` rejected |
| B8 | Missing one chart module does not strip the other usable module |

---

## C. Per-turn independence

Simulate ≥ 5 turns (same chart, different questions / answers / stages / analysis bodies):

| ID | Criterion |
|---|---|
| C1 | Distinct `analysis_id` each turn |
| C2 | No read/copy of prior-turn analysis as current conclusion |
| C3 | Deliberately delay turn-1 analysis until after turn-5; artifact still binds to turn-1 bubble |

---

## D. Basis and terms

| ID | Criterion |
|---|---|
| D1 | `plain_analysis` has no bare classical jargon |
| D2 | `basis_text` may include professional terms |
| D3 | Basis cites real chart data |
| D4 | Term marking is code/SSOT driven |
| D5 | Coinages / definitions from POJU_TERMS only |
| D6 | No parallel hard-coded replace table |
| D7 | zh / en / es / de / fr mark + render + explain |
| D8 | No fake basis when evidence insufficient (`none`) |

---

## E. Authority isolation

Snapshot before/after analysis task:

Analysis must not change RealityFacts, Constraints, Definition, Hypotheses, Conflicts, Blueprint, UnderstandingState (control fields), DIR/DDR, collection progress, Readiness, Gate, next-question legality, Freeze, or report delivery.

---

## F. UI / async / SSE / local merge

| ID | Criterion |
|---|---|
| F1 | Pending → corner pending copy only |
| F2 | Pending not clickable |
| F3 | Completed → in-place view affordance |
| F4 | Default: no title / summary / card |
| F5 | Click expands correct turn |
| F6 | Click again collapses |
| F7 | `none` → no fake link |
| F8 | `failed` / `interrupted` → no eternal spinner |
| F9 | Turn-1 complete event never overwrites turn-2 |
| F10 | Analysis does not delay chat complete / send unlock |
| F11 | Refresh restores **completed** local analysis binding |
| F12 | Primary history excludes analysis bodies |
| F13 | On SSE `complete`, UI updates main chat + unlocks compose **before** stream close |
| F14 | `submitAuthoritativeChatTurn` (or successor) Primary-complete ≠ reader-done |
| F15 | Turn N+1 send does not abort turn N analysis reader |
| F16 | Analysis events after Primary success cannot roll Primary back to failure |
| F17 | Primary/CAS failure → analysis not shown for a missing assistant reply |
| F18 | Refresh while pending + no live task → `interrupted`/`failed`, not pending forever |
| F19 | New authoritative Session snapshot re-merges local analysis (no wipe) |
| F20 | Outbound chat requests strip local analysis meta / bodies |
| F21 | Model emits only `available`/`none`; `unavailable`/`failed`/`interrupted` are code-owned |

---

## G. Multilingual & reply quality

| ID | Criterion |
|---|---|
| G1 | Repo cleared of Primary Chinese character floors |
| G2 | Primary output follows user locale |
| G3 | No fixed-length padding |
| G4 | Reply is not internal step broadcast |
| G5 | Emotion response only from user-expressed content |
| G6 | Investigation depth / legal ask authority preserved |

---

## H. Build & suites

Execute and record real results:

- `tsc --noEmit`  
- Relevant DI2 regression scripts  
- New DI2.1 Primary single-call tests  
- New DI2.1 Personal Analysis independence tests  
- New DI2.1 parallel / SSE tests  
- New DI2.1 privacy boundary tests  
- New multilingual term render tests  
- Production build  

If live OpenRouter / Luna is unavailable: mark **NOT RUN** for live E2E; mocks must not be labeled live E2E PASS.

---

## I. Docs package (DI21-DOC / FU1)

| ID | Criterion |
|---|---|
| I1 | `docs/eastern-os/decision-intake-2.1/` contains README + five contracts |
| I2 | Seven product rules present in README |
| I3 | DI2.0 Phase 3 Q&A docs carry superseded banners without deletion |
| I4 | Docs-only commit lands on `origin/main` before code units |
| I5 | FU1 closes: analysis Luna config, dual SSE lifecycles, interrupt, local merge, trigger/status ownership |

---

## Final delivery receipt fields

See product instruction §9: start/final HEAD, parents, doc + code SHAs, file lists, call-count evidence, parallel timelines, privacy checks, Vercel, `public/sw.js` SHA256 before/after, model-config unchanged confirmation. Unrun items = **NOT RUN**.
