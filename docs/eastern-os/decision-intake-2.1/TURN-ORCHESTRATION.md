# DI2.1 · Turn Orchestration

| Field | Value |
|---|---|
| **Normative** | Yes |
| **Supersedes** | DI2.0 Phase 3 serial `Answer Interpretation → Understanding Response` LLM loop for ordinary Q&A |
| **Does not supersede** | DC write pipeline, Blueprint/DIR/DDR aggregation, Gate/Readiness/budget, conflict/pending/goal-change state machines, Freeze |

---

## 1. Dual-task shape (ordinary turn with usable local chart)

```text
User turn enters authoritative chat
        │
        ├─────────────── parallel start ───────────────┐
        ▼                                              ▼
 [Task A] Primary Q&A (1× LLM)              [Task B] Personal Feature Analysis (1× LLM)
        │                                              │
        ▼                                              │
 Validate joint JSON                                   │
 AnswerEvent + deterministic DC write                  │
 Rebuild Blueprint scope / Understanding / Gate /      │
 Readiness / budget                                    │
 Re-validate question_preferences → pick first legal   │
 CAS commit session                                    │
        │                                              │
        ▼                                              │
 Emit SSE `complete`  ←── chat UI unlocks HERE         │
 (analysis may still be running)                       │
        │                                              ▼
        │                          Emit personal_analysis_* events
        │                          bound to source_turn_id / analysis_id
        ▼
 Client continues reader for analysis events without
 blocking compose unlock
```

### Forbidden patterns

```ts
// FORBIDDEN — serial wait
const qa = await runPrimaryQa();
const analysis = await runPersonalAnalysis();

// FORBIDDEN — wait both before chat complete
const [qa, analysis] = await Promise.all([runPrimaryQa(), runPersonalAnalysis()]);
// ...then only then send complete / unlock UI
```

**Required:** after Primary Q&A succeeds and CAS commits, emit `complete` immediately. Task B never gates Task A’s user-visible completion.

---

## 2. Primary Q&A internal order (single LLM)

Model output is produced **before** DC mutation (same timing risk as today’s Understanding call preceding AnswerEvent write). DI2.1 solves this with **code**, not a second LLM:

1. Load session materials: raw user answer, current question, history, DC, Blueprint, UnderstandingState, budget, authorized roles, legal candidates.  
2. Code builds legal candidate set for the model.  
3. **One** Primary Q&A `callLLM`.  
4. Validate joint JSON (fail closed — **no** automatic JSON repair re-invoke).  
5. `answerEventFromModelDraft` + existing deterministic validators → AnswerEvent.  
6. Code DC update (RealityFacts / Constraints / Conflicts / Definition / confirms).  
7. Reaggregate DIR/DDR; refresh Blueprint active scope; rebuild Understanding / Gate / Readiness / budget.  
8. Walk model `question_preferences` **in order**; pick first still-legal, in-scope, unanswered, under-budget candidate.  
9. Use that candidate’s model `question_text` for the ask (if still asking).  
10. If Gate/Readiness say stop → code wins; no extra LLM to invent a question.  
11. Persist assistant message; emit SSE `complete`.

If preferences are exhausted → existing Gate / Readiness / controlled fallback. **No** third-call “ask anything.”

---

## 3. Init-only (fresh session)

- One Primary Q&A call for first understanding + chat + legal ask preferences.  
- No legacy Answer Interpretation call.  
- No second Understanding Response call.  
- If local chart usable → start Personal Feature Analysis in parallel (**init_only is in trigger scope**).  
- Analysis must not delay first chat `complete`.

---

## 3.1 Which turns start Personal Feature Analysis

See also `PERSONAL-FEATURE-ANALYSIS.md` §3.1.

**In scope** (start analysis when chart usable):

- `init_only` first turn that yields a normal Primary assistant reply  
- Ordinary collecting turns (answer / supplement / correction) that yield a normal Primary assistant reply  

**Out of scope** (do not force analysis):

- No usable chart → code `unavailable`, no invoke  
- Pure system / control paths that do not produce a normal Primary chat reply (terminate, expire, reject, paywall, authority hard-fail, etc.)  
- Historical PPI must not substitute for a current-turn analysis  

**Retry:** user-explicit analysis retry → analysis only (+ new `attempt_id`); never re-run Primary.

---

## 4. Call-count law

| Condition | Primary Q&A | Personal Feature Analysis | Hidden / polish / generic Chat LLM |
|---|---|---|---|
| In-scope turn + usable chart | **exactly 1** | **exactly 1** (parallel) | **0** |
| In-scope turn + no usable chart | **exactly 1** | **0** (code `unavailable`) | **0** |
| Pending Goal/Topic **confirmation** (H5-R1) | **exactly 1** (structured `pending_control_resolution`) | **0** (out of Task B scope) | **0** |
| Out-of-scope system/control (no normal Primary reply) | per existing machine | **0** | **0** |
| Primary JSON/schema fail | 1 failed attempt | must **not** attach to a missing assistant turn if CAS failed | **0** auto-retry Primary |
| User explicit retry of analysis | 0 | 1 (that message / `attempt_id` only) | 0 |

**H5-R1:** Goal Change / Topic Reassessment confirmation no longer uses NL regex as Apply authority. Primary judges semantics once; code authorizes Apply only for explicit accept after binding/Catalog checks. No second LLM and no regex fallback.

Network/provider transport retries must be auditable in logs as HTTP attempts — they must not be marketed as “one logical call” if multiple completion requests fire. Product rule for **generation**: Primary path has **no** automatic second generation invoke for JSON repair (unlike legacy Understanding JSON retry).

---

## 5. SSE — two independent lifecycles (hard)

Production path today: `/api/poju/chat?stream=1` → authoritative turn → `poju-chat-stream` → `readSseAuthoritativeChat()` / `submitAuthoritativeChatTurn()` waits for **stream close** before resolving.

**DI2.1 forbids that single-completion semantics for UI unlock.**

### Lifecycle A — Primary Q&A completion

| Signal | Meaning |
|---|---|
| SSE `complete` | Primary Q&A **and** authoritative Session **CAS succeeded** |

On `complete`, client **must immediately**:

1. Apply main chat / session snapshot for this turn  
2. Unlock compose / send  

`submitAuthoritativeChatTurn()` (or successor) **must not** remain a single Promise that resolves only when the entire SSE reader closes. Implementation may use `onPrimaryComplete`, a dual-Promise API, or equivalent — concrete shape is DI21-D — but behavior is fixed:

- Primary-complete Promise ≠ SSE-reader-done  
- Later analysis events / reader errors **must not** flip a successful Primary into failure  
- Later analysis failure **must not** roll back a successful Primary + CAS  

### Lifecycle B — Personal analysis reader

| Event | Meaning |
|---|---|
| `personal_analysis_pending` | Optional; client may already mark pending on the assistant message |
| `personal_analysis_completed` | Artifact for `analysis_id` + `source_turn_id` (+ assistant message id) |
| `personal_analysis_none` | Model `none` after validation — no fake “view” affordance |
| `personal_analysis_failed` | Code `failed` — stop spinner; optional retry |

Client **must**:

- Keep (or spawn) a reader that continues after Primary-complete  
- Give **each turn** its own reader / association (`source_turn_id` / assistant message id / `analysis_id`)  
- **Not** abort turn N’s analysis reader when the user sends turn N+1  
- Apply late events only to the matching message  
- On refresh / reader death while still `pending` → code status `interrupted` / `failed` (see UI contract) — never infinite pending  

Server **must not** withhold `complete` until analysis finishes.

If Primary or CAS fails: do **not** show analysis as belonging to a non-existent assistant reply; drop or never attach Task B results for that failed turn.

---

## 6. Special control flows (preserve DI2.0 machines)

Do **not** force every path through “ordinary ask”:

- Goal / scope change  
- Conflict clarification  
- Pending bind / confirmation  
- Unknown / declined / off-topic / invalid input  
- Readiness stop / budget stop  
- Terminate / expire / reject / paywall / other pure system control  

Primary Q&A may still run where today’s adaptive turn runs Understanding, but **code** retains final authority. Prefer documenting per-flow wiring in DI21-B implementation notes; contract rule: **no silent deletion** of these machines.

Out-of-scope system/control messages that never emit a normal Primary assistant reply **do not** start Personal Feature Analysis (§3.1).

---

## 7. Three implementation risks (normative warnings)

1. **Do not paste two prompts into one.** Answer interpretation historically ran **before** DC update; Understanding saw the updated DC. DI2.1 uses one model output + **post-update candidate revalidation**.  
2. **Do not run M3 ten-chapter personal analysis every turn.** DI2.1 analysis is a light per-turn artifact (plain + basis + source_fields).  
3. **Do not fake parallelism with `Promise.all` before `complete`, and do not keep `submitAuthoritativeChatTurn` as stream-close-only resolve.** `complete` is the chat UX boundary; analysis rides Lifecycle B.
