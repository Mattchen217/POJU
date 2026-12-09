# DI21-H H2 — Contract Examples

Illustrative shapes (not live Luna transcripts). Field names match production Primary USER / JSON.

## 1. USER fragment — `report_information_needs` (one need)

```json
{
  "report_information_needs": {
    "report_information_needs_version": "1",
    "needs": [
      {
        "need_id": "need:dc:DIR-DEF-PRIORITIES",
        "report_information_needs_version": "1",
        "served_by_units": ["01:B", "05:A", "08:B"],
        "page_segment_units": ["01:B", "05:A", "08:B"],
        "description_zh": "目标优先级顺序",
        "why_it_matters_zh": "解释为何优先某路径、复盘问句对齐衡量维度",
        "source_kind": "decision_context",
        "necessity": "conditional",
        "decision_materiality": "ranking_relevant",
        "ask_policy": "ask_if_material",
        "applicability": "model_judged",
        "readiness_effect": "never_block",
        "missing_behavior": "neutral_qualitative_default",
        "sufficient_when_zh": "目标优先级已知或可由已述目标推断",
        "dir_ids": ["DIR-DEF-PRIORITIES"],
        "related_ddr_ids": [],
        "fact_role_refs": [],
        "code_applicability_active": null,
        "user_ask_eligible": true,
        "fact_summary": {
          "dir_ids": ["DIR-DEF-PRIORITIES"],
          "dir_states": [{ "dir_id": "DIR-DEF-PRIORITIES", "current_state": "unknown" }],
          "sufficiency_hint": "unknown"
        }
      }
    ]
  },
  "investigation_selection_bound_to_legal_candidates": true,
  "turn_control": {
    "can_ask": true,
    "must_ask": false,
    "readiness_status": "continue",
    "unresolved_conflict": false,
    "current_user_message_id": "u1",
    "current_intake_layer": "problem_understanding",
    "scope_locked": true
  },
  "legal_candidates": [
    {
      "candidate_id": "cand_goal",
      "dir_ids": ["DIR-DEF-PRIORITIES"],
      "need_ids": ["need:dc:DIR-DEF-PRIORITIES"],
      "fact_role_codes": ["v1/dir/DIR-DEF-PRIORITIES/role/priority"],
      "intake_layer": "desired_outcome",
      "report_page_ids": ["01"],
      "report_section_ids": ["01:B"],
      "missing_info": "priorities",
      "expected_info": "目标优先级",
      "decision_value": "high",
      "why_it_matters": "排序依据",
      "evidence_requirements": "user_evidence_required"
    }
  ]
}
```

## 2. Model output — `report_need_assessment`

```json
{
  "report_need_assessment": [
    {
      "need_id": "need:dc:DIR-DEF-PRIORITIES",
      "status": "relevant_now",
      "rationale": "用户尚未说明稳定 vs 成长的排序",
      "evidence_anchors": []
    },
    {
      "need_id": "need:dc:DIR-DEF-UNACCEPTABLE",
      "status": "already_sufficient",
      "rationale": "已明确不能接受断缴社保",
      "evidence_anchors": ["fact_constraint_1"]
    },
    {
      "need_id": "need:dc:DIR-OPT-ON-TABLE",
      "status": "relevant_later",
      "rationale": "先澄清优先级再枚举方案"
    },
    {
      "need_id": "need:local:02a-profile-relevant",
      "status": "not_relevant",
      "rationale": "本轮不把本地画像需求当作用户现实采集问题"
    }
  ]
}
```

## 3. Model output — `investigation_path`

```json
{
  "investigation_path": {
    "current_focus": "clarify_priorities",
    "selected_need_id": "need:dc:DIR-DEF-PRIORITIES",
    "selected_candidate_id": "cand_goal",
    "selection_reason": "优先级未知且映射到本轮合法候选",
    "deferred_need_ids": ["need:dc:DIR-OPT-ON-TABLE"],
    "not_relevant_need_ids": [],
    "already_sufficient_need_ids": ["need:dc:DIR-DEF-UNACCEPTABLE"],
    "insufficient_evidence_need_ids": [],
    "topic_reassessment_required": false,
    "next_focus_hints": ["options_after_priorities"]
  }
}
```

## 4. No-question path (`can_ask=true`, `must_ask=false`)

```json
{
  "question_preferences": [],
  "investigation_path": {
    "current_focus": "stabilize_understanding",
    "selected_need_id": null,
    "selected_candidate_id": null,
    "selection_reason": "relevant_later + already_sufficient; no force-ask",
    "deferred_need_ids": ["need:dc:DIR-DEF-PRIORITIES"],
    "not_relevant_need_ids": [],
    "already_sufficient_need_ids": ["need:dc:DIR-DEF-UNACCEPTABLE"],
    "insufficient_evidence_need_ids": [],
    "topic_reassessment_required": false,
    "next_focus_hints": []
  },
  "response": {
    "response_text": "你已经把不能碰的底线说清楚了。接下来不必急着列方案，先把真正看重的排序谈透会更稳。",
    "suggested_replies": []
  }
}
```

## 5. Three-user path sketch (still ≤8 legal-bound)

| User | Work reality | Goals | Expected path |
| --- | --- | --- | --- |
| A | missing | unknown | `relevant_now` on work need + select work candidate |
| B | sufficient | unclear | `already_sufficient` work + `relevant_now` priorities |
| C | sufficient | sufficient | both sufficient; empty prefs when `!must_ask` |
