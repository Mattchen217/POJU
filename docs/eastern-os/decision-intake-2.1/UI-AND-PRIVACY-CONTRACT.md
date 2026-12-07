# DI2.1 · UI and Privacy Contract

| Field | Value |
|---|---|
| **Normative** | Yes |
| **Primary surfaces** | `MessageBubble.tsx`, `POJUChatUI.tsx`, chat types / styles |
| **Removed from** | `DecisionUnderstandingPanel` live personal-pattern section; Understanding UI projection of live PPI |

---

## 1. Chat bubble corner states

Default chat body is unchanged. No default personal-analysis title, card, or summary under the bubble.

### `pending`

- Corner copy (locale): e.g. zh `正在生成个人特征分析...`  
- Light type / low contrast  
- Soft looping ellipsis motion  
- **Not** clickable  
- Allowed only while a **live** analysis task / SSE association exists for that message  

### `completed` (unexpanded)

Applies when local artifact status is model-validated `available` (after code checks):

- Same corner slot replaces pending with e.g. zh `点击查看个人特征分析`  
- Lightweight clickable text  
- No extra “已完成” badge / title strip  

### `expanded` (after click)

Shows only after user click:

1. Title: `个人特征分析` (locale)  
2. Part 1: `plain_analysis`  
3. Part 2: `basis_text` via report-style marked / rich reading renderers  

Click again collapses. Each message expands **only** its own artifact.

### `none`

- Model returned `none` (or equivalent after validation)  
- No fake “view” link  

### `unavailable`

- Code: no usable local chart; model not invoked  
- No pending; no view entry  

### `failed`

- Code: invoke / validation failure  
- Must not spin forever  
- Light failure copy and/or explicit retry  
- Retry re-runs **only** that message’s analysis (`attempt_id`) — not Primary Q&A, not other turns  

### `interrupted`

- Code (client): refresh / close / SSE death while status was still `pending` and no live task remains  
- Must **not** keep showing pending forever  
- Treat as retryable like `failed` (same UX family); copy may distinguish “interrupted” vs hard fail  
- **No** cloud job resume — user must explicitly retry if they want a new attempt  

All strings must be localized (existing app locale system).

---

## 2. Binding rules

Each artifact binds:

- `session_id`  
- `source_turn_id`  
- `analysis_id`  
- Stable `assistant_message_id`  
- Chart fingerprint / schema version (provenance)  
- `attempt_id` when produced by an explicit retry  

Late completion of turn 1 after turn 5 still updates **turn 1** only. No insert into the latest bubble. Survive reorder / remount / refresh via local persistence keys.

---

## 3. Decision Understanding panel

- Remove live personal-feature / PPI section from `DecisionUnderstandingPanel`.  
- `ui-projection` must not project legacy PPI as current DI2.1 analysis.  
- Historical sessions: may tolerate dormant fields; must not drive current-turn UX.

---

## 4. Local persistence + authoritative Session merge (hard)

Personal analysis data’s persistence lifecycle is **independent** of cloud authoritative Session / CAS snapshots.

### Required properties

- Bind to the correct message  
- Survive refresh when **completed** (`available` / `none`)  
- Stay per-turn independent  
- Tolerate out-of-order completion without overwrite races  
- Stay out of user chat **body**  
- Stay out of Primary Q&A model history  

### Side store (preferred) or equivalent

Use a **local side store** (IndexedDB) keyed at least by:

`session_id` + `assistant_message_id` + `analysis_id`  
(and `attempt_id` when applicable)

**Equivalent** designs are allowed if they meet the merge rules below.

### Merge with new authoritative Session snapshots

When the server returns a new Session snapshot after Primary `complete` or later turns:

1. Apply the authoritative session for DC / messages / control state.  
2. **Re-merge** local analysis records onto matching assistant messages.  
3. Authoritative snapshot **must not** wipe local analysis that the cloud never owned.  

If a temporary mirror is kept on `POJUMessage.meta` for UI convenience:

- Outbound `buildRequestBody()` / chat posts **must strip** analysis bodies, `basis_text`, marked basis, and related meta before upload.  
- After applying a new authoritative session, **rehydrate** from the side store (or equivalent) so stripped meta is not lost.

### Refresh / interrupt

| Local state on load | Action |
|---|---|
| Completed artifact present | Restore; show view affordance or none UI |
| `pending` but no live SSE/task for that message | Convert to `interrupted` / `failed` — **never** leave eternal pending |
| No record | No corner UI |

The product **must not** claim an in-flight analysis continues after tab close via cloud/Inngest/Redis — those stores are forbidden for this artifact.

---

## 5. Privacy boundary (hard)

| Allowed | Forbidden |
|---|---|
| Ephemeral server use of chart for the single analysis invoke | Persist full chart or analysis body in cloud Session / Redis / DB / Inngest / report rows |
| Return artifact over SSE to originating browser | New cloud “personal portrait” store |
| Local IndexedDB / message meta (stripped outbound) | Log prompts, full chart, or full analysis text |
| | Upload saved analysis / basis / marked text on later chat posts |
| | Cloud resume of interrupted analysis jobs |

Do not widen Session Authority privacy shell to store DI2.1 analysis.

Primary history construction must exclude:

- `plain_analysis`  
- `basis_text`  
- Marked / glossary-expanded analysis text  
- Any analysis-only meta blobs  

---

## 6. SSE UX coupling — two client lifecycles

See `TURN-ORCHESTRATION.md` §5.

| Lifecycle | Client behavior |
|---|---|
| **A — Primary complete** | On SSE `complete`: update main chat + unlock compose **immediately**. Do **not** wait for stream end. |
| **B — Analysis reader** | Continue reading `personal_analysis_*` for that turn; map by ids; errors after A must not fail A. |

`submitAuthoritativeChatTurn()` must **not** keep “resolve only when SSE fully closes” as the sole UX completion signal. DI21-D chooses the API shape (`onPrimaryComplete`, split promises, etc.).

Personal analysis latency must not delay send-button recovery after a successful Primary turn. Sending turn N+1 must not cancel turn N’s analysis reader.
