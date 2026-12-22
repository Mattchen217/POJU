# DI21-H — Phase E Measurement Protocol R1-FU1-FU2

**Document status:** MEASUREMENT PROTOCOL DRAFT — R1-FU1-FU2  
**Review status:** AWAITING INDEPENDENT REVIEW  
**All new measurement standards in this document:** PROPOSED — AWAITING APPROVAL

This is a measurement protocol draft. It is not an authorization to measure.

| Lock | Status |
|---|---|
| Real performance measurement | **NOT STARTED** |
| Live / Luna / OpenRouter calls | **NOT AUTHORIZED** |
| Production reasoning effort | **HIGH remains the production default** |
| XHigh comparison | **NOT AUTHORIZED** |
| Production instrumentation | **NOT AUTHORIZED** |
| Q&A profile comparison / XHigh | **FORBIDDEN by current runtime policy; must not be bypassed** |
| Phase D D1 | COMMITTED AND PUSHED |
| D1 Code Review | PASS |
| Live E2E | NOT RUN |
| Phase E Preflight | COMPLETE |
| Phase E Protocol R1 | Independent review **NOT PASS** |
| Phase E Protocol R1-FU1 | Independent review **NOT PASS**; this file is R1-FU1-FU2 |

Baseline recorded for this revision:

- Branch: `main`
- HEAD: `8685411e377eb1d64022fac61ae0d8fa69c8ed3f`
- origin/main: `8685411e377eb1d64022fac61ae0d8fa69c8ed3f`

Nothing in this draft is an original Phase E requirement unless Section A cites it as such. R1 path and line citations remain a checklist for later instrumentation design; this FU2 round did not re-verify production source line by line.

Even if this protocol later passes review, that would only allow an instrumentation-design step. It would not authorize instrumentation development, real model calls, or High/XHigh comparison.

---

## Principles retained

1. Primary and PFA are two independent model calls.
2. Primary latency does not include PFA latency.
3. Server `complete` enqueue is not client receipt.
4. Client receipt is not answer render completion.
5. Parse / authorization PASS is not semantic-quality PASS.
6. Production High remains unchanged.
7. Current Q&A profiles cannot use comparison/XHigh; this protocol does not bypass that limit.
8. New standards stay marked **PROPOSED — AWAITING APPROVAL**.
9. Suggestions are not original Phase E rules.
10. Failed, incomplete, and unexpected-outcome samples stay in their pre-call cohort.

Proposed later sequence, not an original Phase E rule (**PROPOSED — AWAITING APPROVAL**):

1. High production-path real performance baseline.
2. Output-completeness and semantic-quality review.
3. Only after data are sufficient, discuss whether XHigh comparison is needed.
4. Only after that, discuss reasoning-tier adjustment.

---

## A. Original Phase E definition and missing items

The repository still has no standalone Phase E plan, measurement protocol, sample size, threshold, budget, or tier rule.

Traceable original statements:

| Source | Original point |
|---|---|
| Original D1 instruction (session record) | After D1 PASS, enter Phase E real performance measurement and tier evaluation. |
| Same instruction | Do not start Phase E performance or reasoning-effort optimization. Do not change High. |
| `DI21-H-PHASE-D-D1-UI-STATE-REPAIR-DELIVERY-RECEIPT.md` | Phase E is real performance measurement and tier evaluation, and only under a separate instruction. |

Still missing from original Phase E, and **not** filled in as original requirements:

- measurement counts, sample sizes, scenario list
- latency thresholds, pass lines, tier conditions
- cold/warm rules
- budget caps
- retention format
- High versus XHigh upgrade or downgrade conditions

Phase E currently has a goal name only. Every executable rule below is a draft proposal.

---

## B. Actual code path and evidence locations

Production Q&A uses `/api/poju/chat?stream=1`. Primary and PFA remain separate model calls. The citations below are the R1 code checklist.

### B1. Request entry and SSE

| Step | File / function | Evidence |
|---|---|---|
| Client send | `lib/poju/session-authority/chat-client.ts` `submitAuthoritativeChatTurn()` | `fetch(AUTHORITATIVE_CHAT_STREAM_ROUTE)` ~L571; body carries `client_turn_id` |
| Route | `app/api/poju/chat/route.ts` `POST` | `runtime = "nodejs"`, `maxDuration = 300` |
| SSE open | `lib/poju/poju-chat-stream.ts` `createPojuChatStreamResponse()` | Immediate `wait_status/message_received` ~L70–L81 |
| Authoritative turn | `executeAuthoritativeChatTurn()` | `lib/poju/session-authority/chat.ts` L153–L171 |
| Agent collecting | `handleUserMessage()` → `runM1ProductionPreLlmTurn()` | `lib/poju/agent.ts` L1263; `lib/poju/collecting-dc-turn.ts` L336 |
| Adaptive | `runAdaptiveQuestionTurn()` | `lib/poju/decision-intake/adaptive-turn.ts` L957 |

### B2. Primary generation invoke start and end

Ordinary collecting path (`adaptive-turn.ts` ~L2778–L2790):

1. `kickPersonalFeatureAnalysisParallel({ eligible: true })`
2. `await generatePrimaryQaTurn(...)`

Kick time is not PFA provider-invocation start. PFA may still skip the model, or start its provider call after Primary has already started.

`generatePrimaryQaTurn()` in `primary-qa-model.ts`:

- L1498 `startedAt`
- L1609 `buildPrimaryUserPayload()` before the model call
- L1686–L1704 exactly one `callQaGptLunaJson()`, `call_type = decision_intake_primary_qa`, timeout 280000
- L1705–L1718 parse immediately after return
- L1709 `call_meta.latency_ms` includes local payload build + one invoke + parse

Transport:

- `call-json.ts` L136 `startTime` before `openRouterResponsesCompletionStream()`
- L217 Luna `total_latency_ms` is one Q&A Luna call wall clock, including HTTP wait and full stream read

### B3. Provider stream events

`lib/llm/openrouter-responses.ts` `openRouterResponsesCompletionStream()`:

| Point | Code | Meaning |
|---|---|---|
| HTTP start | L452 `fetch` | Not separately timestamped |
| Current TTFE/TTFT zero | L531 `wallStarted` | After HTTP success and body exists; excludes pre-body HTTP wait |
| First provider event | L551–L552 | First parseable SSE JSON frame |
| First reasoning-summary delta | L568–L596 | Hook only; no dedicated first-summary millisecond field |
| First JSON text delta | L622–L632 | First non-empty `response.output_text.delta` |
| `model_output_started` | `call-json.ts` L194–L198; stream L153–L167 | Fired on first JSON text delta; UI stops wait copy at `POJUChatUI.tsx` L1200–L1203 |

These provider events are server-side. They are not client render or paint events.

### B4. Parse, salvage, finalization, CAS, SSE complete

| Boundary | Location | Note |
|---|---|---|
| Parse | `parsePrimaryQaModelOutput()` | Fail-closed; no JSON repair re-invoke |
| Salvage | `adaptive-turn.ts` L1566–L1573 | Only if `natural_response === "validated"` |
| Compose | `agent.ts` L1718 | Final bubble composition |
| Finalization | `finalizeCollectingAssistantTurn()` L2196 | Authorization, provenance, sign |
| D1 projection | `stampDecisionUnderstandingBoxOnLastUser()` L2209 | Display binding, not model latency |
| CAS | `chat.ts` L408–L473 | Up to 3 commit-only retries; model is not re-run |
| SSE `complete` enqueue | `poju-chat-stream.ts` L199–L219 `controller.enqueue` via `send()` | Writes `complete` into the response stream. This is not network-transmission completion and not client receipt |
| Stream close | `poju-chat-stream.ts` L291–L293 `controller.close()` | Server closed the response stream. This is not client read completion |

`poju_turn_timing` finishes inside `executeAuthoritativeChatTurn()` (`chat.ts` L162–L167), before SSE `complete` enqueue and before PFA drain.

True network-transmission completion is currently **NOT OBSERVABLE**. This protocol does not invent `server_complete_transmitted`.

### B5. Current client receipt and render path

| Current code point | Location | What it proves |
|---|---|---|
| Wait copy starts before network | `POJUChatUI.tsx` L1714–L1722 `startWaitCopyCarousel()` then `yieldToBrowserPaint()` | Local wait feedback state update can occur before the request leaves |
| Wait copy owns the summary slot | L1065–L1076, L1086–L1088 | While `waitCopyOwnsDisplayRef` is true, SSE reasoning-summary text is kept for diagnostics and is not the visible body |
| SSE `complete` received | `chat-client.ts` L377–L381 `notifyPrimaryComplete()` | Client parsed `complete`; no timestamp today |
| `onPrimaryComplete` | `POJUChatUI.tsx` L1813–L1837 | Starts React state update and `revealReplyFromActivity`; unlocks compose |
| Typewriter start | L988–L1003 | Collecting/understanding replies may set `typewritingMessageId` |
| Typewriter render | `PojuChat.tsx` L700–L709 | Partial text until `onTypewriterDone` |
| Stream function resolve | `chat-client.ts` L554–L557 | After the SSE reader finishes, including PFA drain |

Four client layers must stay distinct:

1. React state update
2. React DOM commit
3. Browser render opportunity
4. Observable actual paint

`onPrimaryComplete` proves receipt and the start of a state update. It does not prove DOM commit, render opportunity, or actual paint. Double `requestAnimationFrame` may indicate a render opportunity; it does not by itself prove that target pixels were presented on screen. `submitAuthoritativeChatTurn()` resolve is later than answer unlock and may include PFA drain.

Workspace UI files currently dirty and therefore not a frozen measurement UI:

- `components/poju/PojuChat.tsx`
- `components/poju/ReasoningSummaryPanel.tsx`
- `components/poju/poju-chat.css`
- `styles/poju-activity.css`

`POJUChatUI.tsx` was clean at R1 start. Client-render measurement still requires a locked UI identity; see Appendix O.

### B6. PFA start, complete, drain, close

| Step | Location | Order |
|---|---|---|
| Bridge install | stream L84–L86 | Before authoritative turn |
| Kick | `kickPersonalFeatureAnalysisParallel()` | Before Primary function call; not awaited. Kick is not provider invoke start |
| Eligible true | `adaptive-turn.ts` L1534, L2780 | Ordinary collecting / init |
| Eligible false | L2516, L4084, L4904 | Intake-control / some pending paths |
| Generate | `generateQaPersonalFeatureAnalysis()` | `call_type = decision_intake_qa_personal_feature_analysis`, production high, `emit_summary: false` |
| No chart | `qa-personal-feature-analysis.ts` L607–L629 | `model_invoked: false`; no generation invocation row |
| After complete enqueue | stream L223–L268 | pending event, then `drainForSse()` |
| Close | stream `finally` | After drain |

PFA failure does not roll back Primary complete.

### B7. What current timing fields actually include

| Field | Includes | Does not include |
|---|---|---|
| `time_to_first_event_ms` | Wait from body-read start to first provider event | Chat request queue, pre-body HTTP, client time |
| `time_to_first_text_ms` | Wait to first JSON text delta | User-visible final answer |
| Luna `total_latency_ms` | One Luna HTTP + stream | Agent compose, CAS, client, the other parallel call’s completion |
| Primary `call_meta.latency_ms` | Payload build + invoke + parse | PFA, CAS, SSE, client |
| `total_server_turn_ms` | Session load, Agent, CAS | Complete enqueue, PFA drain, stream close, client |
| Client function duration | If later measured from Promise resolve | Would include PFA drain; must not be used as answer-render completion |

Current IDs are not one correlation key: `poju_turn_timing.correlation_id`, Primary diag `correlation`, Luna `call_id`, and `client_turn_id`.

Current span defect: Primary and PFA both fall into `luna_pro_request` (`call-json.ts` L147–L153). Parallel calls can collide. Until later instrumentation, Luna metrics must be filtered by `call_type`.

---

## C. Measurement event model

**PROPOSED — AWAITING APPROVAL.** This round defines events only. It does not implement them.

### C1. Identity and clocks

Every measured logical user turn carries:

- `logical_turn_id` — one user send intention; retries of the same intention keep this id
- `measurement_correlation_id` — joins client, server, Primary, PFA, CAS, and review labels
- `session_unit_id` — session identity for clustering
- `test_subject_cluster_id` — randomized, non-identity cluster for the same tester, device, browser, or network setup
- `http_attempt_id` / `request_attempt_ordinal`
- `invocation_id` — one unique id per actual generation invoke
- `idempotency_key` — current production candidate is `client_turn_id`

`test_subject_cluster_id` must not persist real identity, account id, email, or other unrelated personal information.

Clock domains stay separate:

- `client_monotonic` — `performance.now()` on the measuring browser
- `server_monotonic` — server `performance.now()` where available
- `server_wall` — server `Date.now()` only as a wall label, not mixed into monotonic intervals

**Do not subtract absolute timestamps from different clock domains.**  
A client interval uses only client monotonic marks. A server interval uses only server marks of one domain. Cross-layer duration is reported as two separate intervals plus correlation, unless a later approved clock-sync method exists.

Each event records:

- `event_name`
- `measurement_correlation_id`
- `logical_turn_id`
- `clock_domain`
- `t_mono_ms` and/or `t_wall_ms` as appropriate to that domain
- `page_visibility` for client events
- `observation_class` for client render events: `state_update` / `dom_commit` / `render_opportunity` / `actual_paint` / `not_displayed` / `unsupported` / `missing`
- `call_type` / `invocation_id` for model events

### C2. Required client events

All client times use the client monotonic clock.

| Event | Definition | Current data | Needs instrumentation |
|---|---|---|---|
| `client_request_started` | Client begins this HTTP attempt | No timestamp | Yes |
| `client_wait_status_state_updated` | React state for initial wait feedback updated | Wait copy starts locally; no timestamp | Yes |
| `client_wait_status_dom_committed` | Wait-feedback node committed to the DOM | No timestamp | Yes |
| `client_wait_status_render_opportunity` | Browser render opportunity after wait-feedback commit. Double rAF may support this class only | No timestamp | Yes |
| `client_wait_status_actual_painted` | Actual wait-feedback paint, only if a supported paint API observed it | Currently unavailable | Yes, and only with a supported API |
| `client_reasoning_summary_received` | Client parsed a reasoning-summary SSE event | Callback exists; no timestamp | Yes |
| `client_reasoning_summary_display_status` | `displayed` / `not_displayed` / `unsupported` / `missing`. If wait copy occupies the summary slot, record `not_displayed` | Summary may arrive while hidden | Yes |
| `client_reasoning_summary_render_opportunity` | Render opportunity for summary text that was actually selected for display | No timestamp | Yes |
| `client_reasoning_summary_actual_painted` | Actual summary paint, only with a supported paint API | Currently unavailable | Conditional |
| `client_complete_received` | Client SSE parser successfully parsed `complete` | Callback exists; no timestamp | Yes |
| `client_answer_state_updated` | React state update that includes the final answer | `onPrimaryComplete` starts this; no timestamp | Yes |
| `client_answer_dom_committed` | Final answer node committed to the DOM | No timestamp | Yes |
| `client_answer_render_opportunity` | Browser render opportunity after answer commit. Not actual screen paint | No timestamp | Yes |
| `client_answer_actual_painted` | Actual final-answer paint, only if a supported paint API observed it | Currently unavailable | Conditional |
| `client_answer_typewriter_done` | If typewriter ran, full answer text finished displaying. Record the observation class used. If typewriter did not run, record `typewriter_applicable=false` | `onTypewriterDone` exists; no timestamp | Yes |
| `client_stream_closed` | Client SSE reader finished or closed | Reader end exists; no timestamp | Yes |

Paint and fallback rules (**PROPOSED — AWAITING APPROVAL**):

1. Record wait status, reasoning summary, and final answer as three separate observation tracks.
2. If the target browser supports a reliable Element Timing or other actual-paint API for that node, record `*_actual_painted` with API name and browser version.
3. If that API is unsupported, record `actual_paint_status=unsupported` and use `*_render_opportunity` or `*_dom_committed`. Those events must be labeled as not actual screen-paint time.
4. Double `requestAnimationFrame` alone supports only the render-opportunity class.
5. `actual_paint` samples and `render_opportunity` / `dom_committed` samples must not be pooled into one actual-paint latency distribution.
6. If reasoning summary was received but not shown because wait copy owned the slot, or because the UI hid it, record `not_displayed`. Do not record that case as instrumentation missing.
7. Record `document.visibilityState` at the observation time.
8. Samples observed while `visibilityState !== "visible"` stay in a background-tab bucket and are excluded from the normal foreground distribution for that observation class.

Forbidden substitutions:

- React state-setter time is not DOM commit, render opportunity, or actual paint
- Double rAF is not actual paint
- `onPrimaryComplete` time is not answer render completion
- `submitAuthoritativeChatTurn()` Promise resolve is not answer display completion
- `client_stream_closed` is not answer-ready
- Server `complete` enqueue is not client receipt or paint

### C3. Required server events

| Event | Definition | Current data | Needs instrumentation |
|---|---|---|---|
| `server_request_accepted` | Server accepted the chat request and began handling it | No dedicated mark | Yes |
| `server_primary_started` | Primary generation invoke started | Luna start exists; correlation weak | Yes |
| `primary_invocation_started` | Same Primary invoke start, recorded on the invocation row | Partial | Yes |
| `primary_invocation_completed` | Primary generation invoke returned or failed | Partial | Yes |
| `server_complete_enqueued` | Server wrote SSE `complete` into the response stream via enqueue | Event exists; no enqueue timestamp | Yes |
| `pfa_invocation_started` | PFA provider generation invoke started, if the model was invoked | Partial | Yes |
| `pfa_invocation_completed` | PFA generation invoke returned or failed | Partial | Yes |
| `pfa_drain_started` | Server began PFA drain after complete enqueue | Drain exists; no timestamp | Yes |
| `server_pfa_drain_completed` | PFA drain finished, if drain actually ran | Drain exists; no timestamp | Yes |
| `server_stream_closed` | Server called `controller.close()` on the response stream | Close exists; no timestamp | Yes |

`server_complete_enqueued` is not network-transmission completion.  
`server_stream_closed` is not `client_stream_closed`.  
True network-transmission time remains **NOT OBSERVABLE**.

Keep the R0/R1 server/model events as well: Primary first provider event, first reasoning summary, first JSON text delta, parse completed, agent finalization completed.

### C4. Observability matrix for the required events

| Event | Clock | Joinable today | Instrumentation |
|---|---|---|---|
| `client_request_started` | client | No | Required before client latency claims |
| wait / summary / answer state, commit, opportunity | client | No | Required; classes must stay separate |
| `*_actual_painted` | client | No | Only when a supported paint API exists |
| `client_reasoning_summary_display_status` | client | No | Required; hidden summary = `not_displayed` |
| `client_complete_received` | client | No | Required |
| `client_stream_closed` | client | No | Required for client stream lifetime only |
| `server_request_accepted` | server | No | Required |
| `server_primary_started` / invocation start-complete | server | Weak | Required |
| `server_complete_enqueued` | server | No | Required |
| PFA invocation and drain events | server | No | Required when PFA is in scope |
| `server_stream_closed` | server | No | Required |

Until these events exist, formal client-render latency cannot be claimed from current logs.

---

## D. Metric definitions and observability matrix

All definitions below are **PROPOSED — AWAITING APPROVAL**.

### D1. Latency and progress metrics

**Primary TTFE**  
Start: Primary provider HTTP request start.  
End: first provider SSE event of that invoke.  
Existing `time_to_first_event_ms` is only an approximation because its zero is body-read start.

**Primary first JSON text**  
Start: Primary provider HTTP request start.  
End: first non-empty `response.output_text.delta`.  
Name remains Primary first JSON text.

**Initial wait feedback latency**  
Record separately for state update, DOM commit, render opportunity, and actual paint when available.  
Start reference: local send start and `client_request_started`, both recorded, because wait feedback can precede the HTTP attempt.  
This measures local wait UI, not model progress.

**First model-progress observation latency**  
Start: `client_request_started`.  
End: the recorded summary observation class.  
If summary status is `not_displayed`, do not substitute wait-feedback time.

**Primary latency**  
Start/end: one Primary generation invoke.  
Source candidate: Luna `total_latency_ms` where `call_type=decision_intake_primary_qa`.  
Exclude PFA, CAS, SSE, client.

**Server answer-enqueued latency**  
Start: `server_request_accepted`.  
End: `server_complete_enqueued`.  
This is not client receipt and not network-transmission completion.

**Client answer-received latency**  
Start: `client_request_started`.  
End: `client_complete_received`.

**Client answer-render latency**  
Report by observation class:

- received → DOM commit
- received → render opportunity
- received → actual paint, only for actual-paint samples

Do not merge these classes.

**Client answer-fully-displayed latency**  
If typewriter applied, end at `client_answer_typewriter_done` with its observation class.  
If typewriter did not apply, record `typewriter_applicable=false` and use the chosen first-answer observation class.

**Server turn latency**  
Existing `total_server_turn_ms`. Ends before complete enqueue and PFA drain.

**Stream lifetime**  
Client: `client_request_started` to `client_stream_closed`.  
Server: `server_request_accepted` to `server_stream_closed`.  
Report separately. Do not use either as answer-ready.

**PFA latency**  
One PFA generation invoke. Samples with no PFA model call are classified separately and are not given a fake invoke latency.

**PFA tail**  
Defined only when `pfa_drain_started` and `server_pfa_drain_completed` both exist and PFA drain actually ran.  
Interval: `server_complete_enqueued` to `server_pfa_drain_completed`.  
A numeric `0` may be used only for a measured drain interval of zero. It must not also mean “PFA never started”, “PFA did not invoke the model”, “PFA finished before complete enqueue”, or “drain had no data”. Those cases use Appendix M `pfa_invocation_status` and `pfa_drain_status`. Unoccurred invocation or drain must not be filled with a fake `0`.

### D2. Completeness, persistence, failure, retry

**PROPOSED — AWAITING APPROVAL**

Three independent result layers are recorded for every measured turn. They are not interchangeable.

**1. Generation invocation outcome** — whether the model call itself completed:

- `invocation_success` — the invoke returned; later parse failure does not change this
- `provider_error`
- `timeout`
- `abort`
- `incomplete_provider_stream`
- `other_invocation_failure`

**2. Parse / output outcome** — after a returned invoke, whether the output passed parse and structure validation:

- `parse_ok`
- `parse_failure`
- `schema_validation_failure`
- `not_applicable` — used only when the invocation did not return output to parse

**Output completeness** describes only model output and the user-usable answer. It is not a persistence result. Salvage, fail-closed, and truncation are completeness classes, not parse results and not commit results:

- `normal_complete`
- `salvage_natural_only`
- `fail_closed_status`
- `incomplete_provider_stream`
- `truncated_or_length`

**3. Persistence / commit outcome** — whether the turn was durably committed:

- `cas_committed`
- `cas_failed_after_model`
- `cas_not_attempted`
- `idempotent_replay`
- `commit_outcome_unknown`

`cas_failed_after_model` is a persistence / commit outcome. A complete, valid model answer can still fail CAS. CAS failure must not be recorded as output incomplete.

**Logical-turn outcome** is the final user-turn result after parse, authorization, salvage, agent finalization, and CAS. Logical-turn failure may include CAS failure. That does not reclassify the model output as incomplete.

**Failure rates** are three separate metrics. See D4.

**Retry** is no longer one rate. Use Appendix L:

- HTTP request retry
- generation invocation / retry
- CAS commit-only retry
- idempotent replay

Hardcoded `retry_count: 0`, `attempt: 1`, and `retried: false` are not observed retry values.  
Provider-internal or OpenRouter edge retries: **NOT OBSERVABLE**.

### D3. Observability

| Metric | Current reliability | Gap |
|---|---|---|
| Primary TTFE / first JSON text | Partial | Zero point late; no request-relative join |
| Wait / summary / answer render classes | Not measurable | Client observation instrumentation absent |
| Actual paint | Not measurable | No approved paint API in current measurement path |
| Primary latency | Usable if filtered by `call_type` | Shared span name |
| Server answer-enqueued | Not directly available | Complete enqueue untimestamped |
| Client received / rendered | Not measurable | No client timestamps |
| Server turn | Usable as server-turn only | Not answer-enqueued |
| Stream lifetime | Not measurable | Close untimestamped |
| Network transmission completion | NOT OBSERVABLE | Do not invent the metric |
| PFA latency / tail / overlap | Partial / missing | Need invocation timestamps and Appendix M invocation/drain status |
| Completeness / parse / commit / failure | Partial | Scattered logs; layers must stay separate |
| Four retry classes | Not measurable as observations | Constants and missing attempt IDs |
| Provider internal retry | NOT OBSERVABLE | Keep unobservable |

### D4. Failure-rate denominators

**PROPOSED — AWAITING APPROVAL**

| Metric | Numerator | Denominator | Classification | Layering |
|---|---|---|---|---|
| Logical-turn failure rate | Logical turns whose final logical-turn outcome is failure | Logical turns | invocation failure, parse failure, authorization failure, salvage-only if the turn is classified failed, finalization failure, CAS failure, abort, fail-closed, other | By pre-call cohort |
| HTTP request failure rate | Failed HTTP attempts | HTTP attempts | HTTP error, queue, abort, stream ended without complete, other | By retry ordinal and reason |
| Generation invocation failure rate | Generation invocations whose invocation outcome is failure | Started generation invocations | provider_error, timeout, abort, incomplete_provider_stream, other_invocation_failure | Separate Primary, PFA, other `call_type`, and comparison if ever authorized |

Rules:

- One logical turn with three HTTP attempts and two generation invokes still contributes `1` to the logical-turn denominator.
- The same turn contributes `3` to the HTTP denominator and `2` to the generation denominator, if those attempts and invokes actually occurred.
- A logical turn that finally succeeds after retries is a logical-turn success, while the failed intermediate HTTP attempts and failed invokes remain in their own failure rates.
- Primary invocation failure and PFA invocation failure are never pooled into one unlabeled model-failure rate.
- A model invoke that returns normally is `invocation_success`, even if JSON parse or schema validation later fails. That case is invocation success plus parse/output failure. It is not a generation invocation failure.
- Parse failure, authorization failure, salvage, agent finalization failure, and CAS failure are recorded at the layer where they occurred.
- CAS failure may count as logical-turn failure. It does not count as generation invocation failure and does not count as output incompleteness.
- Failed samples stay in both the relevant failure numerator and the relevant denominator.

Example: Primary returns invalid JSON. Record `invocation_success`, `parse_failure`, and logical-turn failure if the turn does not otherwise succeed. Do not increment generation invocation failure.

---

## E. Measurement scenarios and control variables

No new fixed Q&A set. Inputs come from approved existing business paths.

**Cohort rule (PROPOSED — AWAITING APPROVAL):** define every measurement cohort from business conditions knowable before the model call. After the call, classify outcomes. Do not exclude a sample because the result failed, was incomplete, or did not match the hoped-for outcome.

Common pre-call controls:

- locked commit / deployment / UI identity (Appendix O)
- locale
- provider preference
- effort = high
- usable local chart or not
- PFA eligibility knowable before the call
- history length and Primary USER size from existing diag counts/chars
- page visibility
- HTTP attempt ordinal
- whether the turn is an idempotent replay
- `session_unit_id` and `test_subject_cluster_id`

Each logical turn records Primary and PFA as separate invocation rows when those invokes start.

### E1. Ordinary single-turn Q&A
Pre-call cohort: collecting turn with ordinary Primary path. Include every attempt in that cohort, then classify outcome.

### E2. Continuous dialogue with different history lengths
Pre-call cohort: same session, successive collecting turns, bucketed by history length known before the call. These turns are related samples.

### E3. Complex intent and real-world constraints
Pre-call cohort: turns whose input and current understanding state already contain multiple constraints or a complex intent, as defined before the call. Semantic review required.

### E4. Formal-question path
Pre-call cohort: turns whose pre-call path is eligible to display a formal question.  
Include every such attempt, including parse failure, authorization failure, salvage, timeout, and successful display.  
After the call, classify `formal_question_displayed` yes/no, the output completeness class, and the persistence / commit outcome.  
Do not build the cohort from only the turns that successfully displayed a formal question.

### E5. Natural-reply outcome
Natural reply is an **outcome class**, not a success-only scenario filter.  
Turns remain in their pre-call cohort. After the call, classify whether a natural reply was displayed, salvaged, or absent.  
Do not drop turns because the natural reply failed or was missing.

### E6. Output-length analysis
Pre-call cohort is defined by business path and pre-call payload conditions, not by later `completion_tokens`.  
After generation, output length, `completion_tokens`, and `content_chars` are analysis dimensions.  
Do not keep only longer successful outputs. Failed and short outputs stay in the cohort report.

### E7. Parse failure / salvage
Natural failures only. These are parse / output or completeness outcome classes inside the pre-call cohort. A parse failure after a returned invoke stays invocation success. Do not change parser or production rules to manufacture samples.

### E8. Timeout / provider failure
Natural failures only. Client silent retry may create extra HTTP attempts and possibly extra generation invokes; count them with Appendix L. The parent logical turn stays one logical-turn row.

### E9. PFA eligible parallel path
Pre-call cohort: PFA eligible before the call. Record Appendix M timestamps, order fields, `pfa_invocation_status`, and `pfa_drain_status`. Do not add PFA latency into Primary latency. Do not attribute Primary latency change to PFA without resource-contention evidence.

### E10. PFA not eligible
Pre-call cohort: PFA not eligible. This is a different business path. Do not pool it with ordinary collecting as an uncontrolled comparison.

---

## F. Sample size and statistical method

All numbers and reporting rules here are **PROPOSED — AWAITING APPROVAL**.

### F1. Exploratory pilot only

The earlier 8–12 independent-session idea remains only an **exploratory pilot candidate**.

It is:

- insufficient for a population performance conclusion
- insufficient for formal P90/P95 tier judgment
- insufficient for a High/XHigh decision

Same-session successive turns are related samples.  
Repeated calls of the same input are related samples.  
Different `session_id` values created by the same tester, browser, device, or network setup are not automatically independent.

### F2. Required report counts

Every report includes:

- test subject cluster count
- independent session count
- logical turn count
- same-session repeated turn count
- actual Primary invocation count
- actual PFA invocation count
- actual other invocation count
- HTTP request attempt count
- CAS commit attempt count
- idempotent replay count
- generation retry count, reported as a subset of invocation rows
- logical-turn failure count and success count
- HTTP attempt failure count and success count
- generation invocation failure count and success count, by call_type
- parse / output outcome counts, including parse failure after invocation success
- persistence / commit outcome counts, including `cas_failed_after_model`
- for each metric, the number of samples that reached that metric’s valid endpoint, split by observation class where relevant

Success latency and the three failure rates are reported separately.  
Failed samples are not deleted to improve latency percentiles.

### F3. Descriptive statistics for the pilot

For the exploratory pilot, report at least:

- raw sample counts listed in F2
- P50
- observed min/max range
- the three failure rates, by class

P90/P95 may be computed only as optional descriptive numbers after an approved sufficiency review. They must not be treated as representative merely because a count exceeded 8. Sufficiency depends on cluster count, independent units, clustering, provider mix, cache/isolate mix, failure rate, and the decision being asked. That sufficiency rule remains **PROPOSED — AWAITING APPROVAL**.

### F4. Clustering

Keep both `session_unit_id` and `test_subject_cluster_id`.  
Pilot summaries must show cluster-level, session-level, and turn-level counts.  
Five turns from one session are not five independent samples.  
Multiple sessions from one `test_subject_cluster_id` are not automatically fully independent observation units.

### F5. Insufficient samples

If cluster count, independent units, or endpoint-reaching samples are insufficient, report only descriptive statistics and observed range. Do not issue pass/fail or tier conclusions.

### F6. Strata

Report separately, and do not collapse into one warm/cold label:

- provider preference
- actual served provider
- `cached_tokens` = 0 / >0 / usage missing
- runtime isolate = new / reused / unknown
- serverless cold-start evidence = present / absent / unknown
- provider queue evidence = present / absent / unknown
- page visibility
- client observation class
- `pfa_invocation_status` and `pfa_drain_status` from Appendix M

`cached_tokens > 0` is not warm.  
A new isolate is not model cold start.  
Missing evidence stays `unknown`.

---

## G. Quality and performance as separate evaluations

Three independent results:

1. **Structure / process quality** — JSON parse, formal-ask authorization, Need/Path linkage, provenance, normal completion versus salvage, D1 formal-question display binding, agent finalization. Persistence / commit outcome is recorded beside this layer and is not treated as output completeness.
2. **Semantic quality** — human review under Appendix N.
3. **Performance** — the latency, completeness, failure, and retry metrics in this protocol.

Parse failure after a successful invoke remains a structure / process result and a parse / output outcome. It is not a generation invocation failure. CAS failure remains a persistence / commit outcome and may contribute to logical-turn failure.

JSON parse success or D1 provenance PASS cannot replace semantic-quality evaluation.

Semantic dimensions, each scored separately on the Appendix N 0–3 scale:

- understanding accuracy
- fact fidelity
- constraint retention
- question relevance
- final usability

Existing evidence: H5-R4 Live Model E2E remains **NOT RUN**. Real-model semantic quality is unverified. Offline fixtures and parse success are not semantic PASS.

No automatic downgrade, no speed-only quality rule, and no semantic total-score pass threshold are designed here.

---

## H. High / XHigh candidate framework and experiment boundary

### H1. Current rules

- Production `getPojuReasoningPolicy(..., "production")` returns `high`.
- Primary defaults to `production`.
- PFA uses `mode: "production"`.
- `xhigh` exists only in `comparison` mode, and only for `COMPARISON_ALLOWED`.
- Q&A profiles `general_interview`, `fact_conflict`, `understanding_synthesis`, and `complex_chart_interpretation` throw if comparison is requested.
- Model is `openai/gpt-6-luna-pro`.
- Providers are Azure → OpenAI, `allow_fallbacks: false`.

### H2. Unsupported judgments

There is still no real baseline. No claim is made that High is too slow, that XHigh would improve Q&A quality, or that any tier should change.

### H3. Boundary until High baseline review

Until High baseline measurement is complete and independently reviewed:

- do not run XHigh comparison
- do not change the Q&A comparison allowlist
- do not change production reasoning policy
- do not add automatic upgrade or downgrade logic
- do not bypass current Q&A profile limits in order to test XHigh

### H4. Future comparison harness, if later approved

If XHigh comparison is later approved, it needs a separate isolated harness:

- does not write production session state
- does not bypass current Q&A profile limits
- uses comparable input and model/provider conditions
- has a separately approved extra-call budget
- is reported separately from the production High baseline

This round does not implement that harness. Current XHigh comparison calls remain **0**. Comparison invocation rows, if ever authorized, would be counted in the actual-invocation total and would not be added a second time as retries.

### H5. Candidate evaluation dimensions, no thresholds

- client answer render latency, by observation class
- Primary latency
- output completeness
- parse / output outcome
- persistence / commit outcome
- the three failure rates
- semantic quality scores
- context fidelity
- PFA overlap, `pfa_invocation_status`, `pfa_drain_status`, and separately reviewed business value

No upgrade or downgrade threshold is set.

---

## I. Budget and data security

POJU code marks cost unavailable. Billing SSOT remains the OpenRouter dashboard. This round makes no model calls and records no measured cost.

### I1. Call accounting

Budget uses actual generation invocation rows, not logical session count, and not a second addition of retries.

**PROPOSED — AWAITING APPROVAL** formula:

```
Total actual generation invocations =
  Primary invocation rows
  + PFA invocation rows
  + Other invocation rows
  + Comparison invocation rows
```

Rules:

- Each actual generation invocation has one unique `invocation_id`.
- A retry invocation is already one row inside the matching `call_type` count. Generation retries are counted separately as a subset and are not added again to the total.
- An HTTP retry does not automatically create a generation invocation.
- A CAS commit retry does not create a generation invocation.
- An idempotent replay creates no generation invocation when the model is not called again.
- PFA is never a Primary retry.
- Comparison invocation rows remain 0 unless separately authorized.

Also record, without adding them into the generation-invocation total:

- HTTP request retries
- CAS commit-only retries
- idempotent replays
- generation retry count, as a subset of invocation rows

Budget reserve is per started `invocation_id`, including invocations that later fail, time out, or abort, because those outcomes may still be billed. Whether a given failure is billed is currently uncertain and must be checked against the provider dashboard after an authorized run.

### I2. Caps

Final call cap and cost cap remain:

**PROPOSED — AWAITING APPROVAL**

No cap is executed in this round.

### I3. Persist only non-sensitive measurement data

Allowed:

- correlation / logical turn / invocation / session / cluster IDs
- model / served provider / preference
- effort, call_type, timing, token usage, finish reason
- generation invocation outcome, parse / output outcome, output completeness, persistence / commit outcome, failure, and retry class
- client observation class and display status
- structure-quality labels
- semantic-review scores and category labels
- baseline identity fields from Appendix O

Forbidden to persist:

- API keys
- full user original text
- full prompt
- full chart or PFA body
- reasoning-summary body
- real identity, account identifiers, or unrelated personal information

Semantic review access is governed by Appendix N. Measurement logs remain non-sensitive.

---

## J. Items still requiring user decision and approval

1. Whether R1-FU1-FU2 is acceptable for a later instrumentation-design step.
2. Measurement environment: local, preview, or production.
3. Exact baseline lock values in Appendix O.
4. How `test_subject_cluster_id` is assigned without storing identity.
5. Exploratory pilot size, and the later sufficiency rule for any P90/P95 use.
6. Call cap, cost cap, and stop-on-failure conditions.
7. Whether failed/aborted started calls are inside the cost reserve. This protocol proposes yes, per `invocation_id`.
8. Semantic-review source, consent, reviewer assignment, and temporary-access method.
9. Whether the first authorized run requires actual-paint APIs, or may report only render-opportunity / DOM-commit classes.
10. Typewriter reporting class when typewriter applies.
11. Provider / cache / isolate / visibility / observation-class strata required in the first report.
12. Retention location and duration for non-sensitive labels.
13. Separate later authorization for High baseline measurement.
14. Separate later authorization, if ever, for an isolated XHigh comparison harness.
15. Whether dual independent semantic review is required for the first review sitting.

Until those approvals, High stays the production default, XHigh comparison stays unauthorized, and instrumentation stays unauthorized.

---

## Appendix K. Client render and wait-versus-progress rules

**PROPOSED — AWAITING APPROVAL**

Current UI facts that the protocol must respect:

- Wait copy starts before the network call (`POJUChatUI.tsx` L1714–L1722).
- Wait copy can occupy the same visible summary slot (`waitCopyOwnsDisplayRef`, L1065–L1088).
- `model_output_started` stops wait copy (`L1200–L1203`) when the first JSON text delta arrives. That is still not the final answer.
- `onPrimaryComplete` updates session state and calls `revealReplyFromActivity` (`L1813–L1837`).
- Collecting replies may typewrite (`L988–L1003`; `PojuChat.tsx` L700–L709).

Therefore:

- Fast wait-copy update must not be reported as model progress.
- Reasoning-summary receipt must not be reported as summary display.
- Hidden summary is `not_displayed`.
- Answer state update, DOM commit, render opportunity, and actual paint are different classes.
- Double rAF cannot by itself fill the actual-paint class.
- Background-tab observations are retained and excluded from the normal foreground distribution for that class.

---

## Appendix L. Retry data model

**PROPOSED — AWAITING APPROVAL.** This appendix defines records only. It does not change retry behavior.

### L1. HTTP request retry

One row per HTTP attempt of a logical user turn:

- `logical_turn_id`
- `http_attempt_id`
- `retry_ordinal` (0 for the first attempt)
- `retry_reason` (`provider_queue`, `server_persistence_unavailable`, `session_revision_conflict`, `soft_infra`, `user_retry`, `other`)
- `idempotency_key`
- `final_http_result`

Current client sources to observe later, not change now:

- silent provider-queue / infra retry, `MAX_SILENT_INFRA_RETRIES = 3` (`POJUChatUI.tsx` L319–L320, L2076–L2098, L1958–L1961)
- recoverable authority retry (`L1846–L1917`)

### L2. Generation invocation

One row per actual model generation invoke:

- `invocation_id`
- `logical_turn_id`
- `http_attempt_id`
- `call_type` (`primary` / `pfa` / other / comparison)
- `attempt_sequence` within that call_type and logical turn
- `is_generation_retry` true/false
- `invocation_started`
- `invocation_completed` or `invocation_failed`
- `generation_invocation_outcome` (`invocation_success` / `provider_error` / `timeout` / `abort` / `incomplete_provider_stream` / `other_invocation_failure`)
- `parse_output_outcome` recorded after the invoke, never written back as invocation failure
- `retry_reason` if this invoke is a repeat
- `model`
- `served_provider`

Rules:

- Multiple HTTP requests are not automatically multiple model calls.
- An idempotent replay that returns a committed result without a new invoke is not a generation retry.
- PFA invokes are not Primary retries.
- Retry rows remain inside the call_type invocation count.
- Primary JSON repair retry is currently designed as zero; still record observed Primary invoke count.
- If the invoke returns, `generation_invocation_outcome` is `invocation_success`, even when later parse or schema validation fails.
- Parse failure, authorization failure, salvage, finalization failure, and CAS failure are not generation invocation outcomes.

### L3. CAS commit-only retry

One row per CAS commit attempt after model success:

- `logical_turn_id`
- `cas_attempt_ordinal` (current max 3, `chat.ts` L408–L415)
- `cas_retry_reason`
- `cas_result`
- `persistence_commit_outcome`

CAS retries are not generation retries. A CAS failure is a persistence / commit outcome. It is not an output-completeness class and not a generation invocation failure.

### L4. Idempotent replay

One row when the server returns an already committed turn:

- `logical_turn_id`
- `idempotency_key`
- `replay_http_attempt_id`
- `model_reinvoked` true/false

If the committed result is reused and no model is called, this is not a generation retry. Current server path: `chat.ts` L201–L215 and L227–L238.

### L5. Observability limits

- `retry_count: 0` is a constant, not an observation
- `attempt: 1` proves the current caller recorded one generation invoke; it does not prove the network or provider made no retry
- `retried: false` is a constant
- Provider-internal / OpenRouter edge retry: **NOT OBSERVABLE**

---

## Appendix M. PFA parallel evaluation

**PROPOSED — AWAITING APPROVAL**

Kick time is recorded only as `pfa_kick_called`, and only as a control-flow mark. It is not PFA invocation start.

Each logical turn records these timestamps when the corresponding event occurs:

- `primary_invocation_started`
- `primary_invocation_completed`
- `pfa_invocation_started`
- `pfa_invocation_completed`
- `server_complete_enqueued`
- `pfa_drain_started`
- `pfa_drain_completed`
- `server_stream_closed`

From those timestamps, record order with one explicit field per comparison. Each field takes exactly one value: `before` / `after` / `same_timestamp` / `unknown`.

- `pfa_invocation_started_vs_primary_invocation_started`
- `pfa_invocation_completed_vs_primary_invocation_completed`
- `pfa_invocation_completed_vs_server_complete_enqueued`

Order rules:

- If both timestamps exist, have sufficient precision, and one is earlier, record `before` or `after`.
- If both timestamps exist and are equal at the recorded precision, record `same_timestamp`.
- If either timestamp is missing, precision is insufficient, or order cannot be confirmed, record `unknown`.
- Do not represent an unresolved comparison as two `false` booleans.
- Do not use bare `before_primary` / `after_primary` fields.

`pfa_invocation_status` and `pfa_drain_status` are independent dimensions. One turn records one value from each.

`pfa_invocation_status`:

- `not_eligible`
- `eligible_not_started`
- `started_model_not_invoked`
- `invoked_completed`
- `invoked_failed`
- `invoked_interrupted`
- `unknown`

`pfa_drain_status` is recorded from whether drain actually ran. It is not inferred only from invocation status:

- `not_started` — drain did not begin
- `completed_with_data` — drain completed and had sendable data
- `completed_no_data` — drain completed and had no sendable data
- `interrupted` — drain started and then stopped before completion
- `unknown` — drain result cannot be determined

Required combinations remain independently recordable, including:

- not eligible → `not_eligible` + the observed drain status
- eligible but never started → `eligible_not_started` + the observed drain status, commonly `not_started`
- PFA flow started, model not invoked → `started_model_not_invoked` + the observed drain status
- invocation completed, drain has data → `invoked_completed` + `completed_with_data`
- invocation completed, drain has no data → `invoked_completed` + `completed_no_data`
- invocation failed or interrupted → `invoked_failed` or `invoked_interrupted` + the observed drain status
- drain started and then interrupted → any invocation status + `interrupted`
- result cannot be determined → `unknown` on the unresolved dimension

Also record:

- `pfa_eligible`
- `pfa_model_invoked`
- `pfa_served_provider`
- `primary_served_provider`
- `stream_closed_after_pfa_drain` true/false/unknown

PFA tail is computed only for drain intervals that actually ran. Do not fill a fake `0` for an invocation or drain that did not occur. Non-drain statuses are reported as status values, not as tail `0`.

Also record whether Primary and PFA shared, as far as evidence allows:

- model
- provider
- rate-limit / queue signal
- serverless runtime / isolate
- resource pool

If current evidence cannot show contention, a Primary latency difference must not be attributed to PFA.  
Do not compare ordinary collecting with intake-control, or eligible with ineligible paths, as an uncontrolled A/B.

Primary latency and PFA latency stay in separate metric tables.

---

## Appendix N. Semantic-quality review and privacy procedure

**PROPOSED — AWAITING APPROVAL**

Semantic review needs a comparison of input and output. Persistent measurement logs still must not keep full user text, prompts, charts, or PFA bodies.

### N1. Allowed sample sources

Only:

1. dedicated test sessions created for this review, with explicit consent for semantic-quality review; or
2. another source later approved in writing, with the same consent.

Unauthorized production or leftover workspace transcripts are excluded from human content review.

### N2. Consent

A sample enters human review only when the input owner has explicitly agreed that the content may be used for semantic-quality review. No consent, no content review. The sample may still contribute non-sensitive performance and structure labels if those were separately authorized.

### N3. Review access

Preferred order:

1. reviewer inspects the turn in the user’s local session, on the measurement device, without exporting the transcript; or
2. temporary controlled access for the review sitting only, with no durable copy of raw input/output.

Reviewers see only the consented sample under review.

### N4. Score scale

Each of the five dimensions is scored independently on this candidate scale:

| Score | Meaning |
|---|---|
| 0 | Not met, or a material error is present |
| 1 | Partly met, with a clear omission or deviation |
| 2 | Largely met, with only a minor issue |
| 3 | Fully and accurately meets the current dimension |
| `unable_to_judge` | The reviewer cannot decide from the available consented material |

No total-score pass threshold is defined.

### N5. Dimension guidance

**Understanding accuracy**  
Does the reply address the user’s actual question and decision need?  
Typical issues: answers a different question; treats a side remark as the main ask; ignores the current investigation goal.

**Fact fidelity**  
Does the reply preserve user-provided facts?  
Typical issues: invents facts; changes a stated fact; drops a fact that the reply then relies on.

**Constraint retention**  
Does the reply keep real-world limits the user already gave?  
Typical issues: ignores time, budget, role, location, or non-negotiable limits; proposes an action that violates a stated constraint.

**Question relevance**  
If the turn asks a follow-up, is that question tied to the current investigation path?  
Typical issues: generic question; repeats an already answered point; asks outside the active path. If the turn has no follow-up question, record `not_applicable` for this dimension rather than a forced 0–3 score.

**Final usability**  
Can the user act on or answer from the displayed reply?  
Typical issues: empty or status-only text where a usable reply was required; salvage text that does not respond to the user; reply too incomplete to use. Structure success alone does not earn a 3.

### N6. Review process

Proposed process, awaiting approval:

- Prefer two independent reviewers for each consented sample.
- Reviewers must not see performance timings, token counts, or latency rank before scoring.
- Reviewers may see the consented input/output needed for the semantic judgment.
- If the two reviewers differ by more than 1 point on a dimension, or one marks `unable_to_judge` and the other gives a score, a third adjudicator decides that dimension.
- If adjudication still cannot decide, persist `unable_to_judge`.
- If dual review is not approved for the first sitting, a single reviewer may score, and the report must say that scores are single-reviewer and unadjudicated.

### N7. What may be persisted after review

- `measurement_correlation_id`
- scores or `unable_to_judge` / `not_applicable` for the five semantic dimensions
- category / issue type
- reviewer cluster id and review timestamp
- whether the score was single-reviewer, dual-agreed, or adjudicated
- structure-quality labels already allowed in Section I

### N8. What must not be persisted for review

- full user original text
- full prompt
- full model answer body
- chart or PFA body
- reasoning-summary body
- reviewer real identity beyond an approved non-identity reviewer id

If a later audit needs to re-open content, it must use the same temporary or local access path, not a stored transcript archive.

### N9. Independence of results

A turn can be:

- structure PASS, semantic low score, performance slow
- structure FAIL, semantic not reviewed
- structure PASS, semantic high score, performance slow

These outcomes stay in separate columns.

---

## Appendix O. Measurement environment and UI baseline lock

**PROPOSED — AWAITING APPROVAL**

Formal measurement cannot mix uncommitted local UI with a remote deployment.

Before any authorized run, lock and record:

- exact commit SHA under test
- deployed deployment ID
- frontend/UI commit
- backend commit
- model
- served provider, per invoke
- reasoning effort
- feature flags
- relevant runtime configuration, including timeout and provider allowlist
- locale
- `locked_provider`
- browser name and version
- whether an actual-paint API is supported in that browser
- page visibility during the turn
- network-environment class, when observable
- whether any deployment or configuration change occurred during the measurement window

If client-render data were collected on uncommitted UI changes, that batch cannot be pooled with a committed deployment version.  
Actual-paint samples and render-opportunity samples remain separate even inside one locked UI version.

This R1-FU1-FU2 round does not freeze or clean the existing workspace, and does not modify non-protocol files. The dirty UI files listed in B5 remain untouched. They are a reason the UI baseline is not yet locked.

---

## Appendix P. Provider, cache, isolate, and queue strata

**PROPOSED — AWAITING APPROVAL**

Record separately:

| Variable | Values | Not equivalent to |
|---|---|---|
| Provider preference | `locked_provider` / default order | Actual served provider |
| Actual served provider | azure / openai / provider_unknown | Preference |
| Provider internal retry | observed / NOT OBSERVABLE | Application retry |
| `cached_tokens` | 0 / >0 / usage missing | Warm start |
| Runtime isolate | new / reused / unknown | Model cold start |
| Serverless cold-start evidence | present / absent / unknown | New isolate by itself |
| Provider queue evidence | present / absent / unknown | Model generation latency |

No reliable model-server cold-start evidence means that dimension stays **NOT OBSERVABLE** or `unknown`. Samples are not forced into cold or warm.

---

## Appendix Q. Execution order after protocol approval

**PROPOSED — AWAITING APPROVAL**

1. Independent review of this R1-FU1-FU2 protocol.
2. If accepted, a separate instrumentation-design instruction. Acceptance would not authorize instrumentation development.
3. Baseline lock.
4. High production-path real performance baseline, only after measurement authorization, budget cap, sample plan, and stop conditions.
5. Completeness and semantic-quality review.
6. Sufficiency review of the data.
7. Only then, discussion of whether an isolated XHigh comparison is needed.
8. Only after that, discussion of reasoning-tier adjustment.

This R1-FU1-FU2 document stops before step 1’s outcome. It does not start instrumentation or measurement.

---

## Appendix R. Review handling retained from earlier revisions

R1-FU1 items retained:

1. Budget formula no longer adds generation retries on top of Primary/PFA invocation rows.
2. Client render is split into state update, DOM commit, render opportunity, and actual paint; double rAF cannot prove actual paint; hidden summary is `not_displayed`.
3. `server_complete_emitted` is replaced by `server_complete_enqueued`; network transmission remains NOT OBSERVABLE; server and client stream close stay separate.
4. PFA order uses invocation timestamps and explicit reference events; kick is not provider start; tail `0` is not reused for non-drain outcomes.
5. Failure rates are split into logical-turn, HTTP-attempt, and generation-invocation rates, with call_type layering.
6. E4–E6 cohorts are pre-call; outcomes are classified after the call; outcome-based exclusion is forbidden.
7. `test_subject_cluster_id` is added; session count alone is not treated as full independence.
8. Semantic 0–3 guidance, dual-review proposal, adjudication, and `unable_to_judge` are added; no total-score pass threshold is set.

R1-FU1-FU2 items:

1. Generation invocation outcome is separated from parse / output outcome and logical-turn outcome. A returned invoke with invalid JSON is invocation success plus parse failure.
2. `cas_failed_after_model` is removed from output completeness and recorded as a persistence / commit outcome.
3. Appendix M now records independent `pfa_invocation_status` and `pfa_drain_status`, and order comparisons use `before` / `after` / `same_timestamp` / `unknown`.

---

## R1-FU1-FU2 protection statement

This revision modifies only the protocol document and its revision summary. It does not implement instrumentation, run models, change production code, change tests, build, deploy, commit, or push.

Final intended status:

**PHASE E R1-FU1-FU2 — AWAITING INDEPENDENT REVIEW**
