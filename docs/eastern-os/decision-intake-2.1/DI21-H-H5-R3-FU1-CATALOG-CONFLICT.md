# DI21-H H5-R3-FU1 — Dynamic Catalog Prompt + Conflict Clarification Primary Ownership

## Finding A — Catalog is the only Topic Pack allowlist

Primary must select `primary_topic_code` / `secondary_topic_codes` only from:

`USER.topic_classification_context.legal_topic_codes`

When `catalog_ok` is false or the list is empty: `primary_topic_code=null`, `secondary_topic_codes=[]`, no high-confidence Catalog claim.

`validateTopicHypothesis()` remains code-side authority. Production `TopicClassifyResult.topic_tags` is an open `string[]`. `LegacyTopicTag` / regex `classifyDecisionTopic` are historical only.

## Finding B — Conflict Clarification is Primary-owned

Eligible active Conflict Clarification turns:

1. Code-only preflight (empty / continue token / lockout / idempotent replay)
2. Exactly one Primary Q&A call
3. Validate `intake_protection_resolution` then apply the protection state machine
4. Validate `conflict_clarification_resolution` (separate from H5-R1/R2 fields)
5. Only `select_fact` + `explicit` + authorized `fact_id` enters `clarifyConflict` + C1 persist
6. Uncertain / unrelated / neither_accurate / ambiguous → keep conflict open
7. Primary/schema failure → no streak bump, no conflict mutation, recoverable

`resolveConflictChoice` / `parseExplicitChoice` are not production semantic authorities.
