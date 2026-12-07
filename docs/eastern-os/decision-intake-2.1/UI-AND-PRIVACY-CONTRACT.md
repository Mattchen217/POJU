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

### `completed` (unexpanded)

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

- No fake “view” link  

### `unavailable`

- No model call; no pending; no view entry  

### `failed`

- Must not spin forever  
- Light failure copy and/or explicit retry  
- Retry re-runs **only** that message’s analysis task — not Primary Q&A, not other turns  

All strings must be localized (existing app locale system).

---

## 2. Binding rules

Each artifact binds:

- `source_turn_id`  
- `analysis_id`  
- Stable assistant message id  
- Chart fingerprint / schema version (provenance)  

Late completion of turn 1 after turn 5 still updates **turn 1** only. No insert into the latest bubble. Survive reorder / remount / refresh via local persistence keys.

---

## 3. Decision Understanding panel

- Remove live personal-feature / PPI section from `DecisionUnderstandingPanel`.  
- `ui-projection` must not project legacy PPI as current DI2.1 analysis.  
- Historical sessions: may tolerate dormant fields; must not drive current-turn UX.

---

## 4. Local persistence

Store artifacts in **browser local** state / IndexedDB (message `meta` and/or side table).

Must:

- Bind to the correct message  
- Survive refresh  
- Stay per-turn independent  
- Tolerate out-of-order completion without overwrite races  
- Stay out of user chat **body**  
- Stay out of Primary Q&A model history  

---

## 5. Privacy boundary (hard)

| Allowed | Forbidden |
|---|---|
| Ephemeral server use of chart for the single analysis invoke | Persist full chart or analysis body in cloud Session / Redis / DB / Inngest / report rows |
| Return artifact over SSE to originating browser | New cloud “personal portrait” store |
| Local IndexedDB / message meta | Log prompts, full chart, or full analysis text |
| | Upload saved analysis / basis / marked text on later `buildRequestBody()` chat posts |

If artifact lives in `POJUMessage.meta`, **`chat-client` outbound session must strip** analysis bodies before authority upload so they never re-enter Primary history or cloud privacy shell.

Do not widen Session Authority privacy shell to store DI2.1 analysis.

---

## 6. SSE UX coupling

See `TURN-ORCHESTRATION.md`: `complete` unlocks chat; analysis events update corner state asynchronously. Personal analysis latency must not delay send-button recovery after a successful Primary turn.
