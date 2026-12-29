import type { POJUSessionState } from "../types";

// A missing blueprint is normal when opening failed before the seed commit.
// The legacy "probe" creates a job, so exclude intake even before IDB recovery.
export function ownsIntakeHistory(s: POJUSessionState) {
  return !!s.decision_blueprint || s.messages.some(m => m.role === "assistant" &&
    (m.meta?.m1_outcome || m.meta?.m1_fail_closed || m.meta?.m1_planner_blocked ||
      m.meta?.di2_authorized_ask_displayed));
}

// Display eligibility alone is never authority. The server runs this over the
// signed ticket matching the live revision, generation, owner and witness.
export function failedIntakePair(s: POJUSessionState) {
  const assistant = s.messages.at(-1), user = s.messages.at(-2);
  const meta = assistant?.meta;
  if (assistant?.role !== "assistant" || !assistant.client_id || !meta ||
      user?.role !== "user" || !user.client_id || user.is_rejected || !user.content.trim() ||
      user.meta?.attachment_preview || meta.di2_authorized_ask_displayed || meta.m1_authorized_question ||
      meta.m21_readiness_stop || s.main_delivery_done || s.pending_delivery_job_id ||
      s.pending_decision_report_job_id || s.decision_context?.status === "final" ||
      s.pending_answer_resolution || s.pending_intake_control ||
      s.agent_v2?.current_phase !== "collecting_context") return;
  const failed = meta.m1_planner_blocked && meta.m1_outcome === "understanding_model_failed" ||
    meta.m1_fail_closed && (meta.m1_outcome === "answer_interpretation_failed" ||
      meta.m1_outcome === "answer_interpretation_invalid_schema");
  if (!failed || s.last_answer_event?.client_turn_id === user.client_id ||
      s.decision_context?.reality_facts.some(f => f.source_turn_id === user.client_id) ||
      s.decision_context?.constraints.some(f => f.source_turn_id === user.client_id) ||
      s.intake_answer_sources?.some(r => r.source_turn_id === user.client_id &&
        (r.interpretation || r.volunteered_bindings?.length || r.raw_user_statement !== user.content.trim()))) return;
  return { assistantId:assistant.client_id, userId:user.client_id, text:user.content };
}

export function rewindIntake(s: POJUSessionState) {
  const pair = failedIntakePair(s);
  if (!pair) return;
  // Retain the original user message, including timestamp and identity.
  return {...s, messages:s.messages.slice(0,-1),
    intake_answer_sources:s.intake_answer_sources?.filter(r => r.source_turn_id !== pair.userId)};
}

const attempted = new Set<string>();
export function suppressReload(id:string) { attempted.add(id); }
export function claimReload(initial:POJUSessionState, head:POJUSessionState,
  reload:boolean, wasPending?:boolean) {
  if(!reload || wasPending || initial.session_id!==head.session_id ||
      initial.session_revision!==head.session_revision || attempted.has(head.session_id)) return false;
  const pair=failedIntakePair(head);
  if(!pair) return false;
  // Never replay over a newer input. Some old builds appended a stray
  // Segment-2 failure after the signed chat, without changing its revision.
  const at=initial.messages.findIndex(m=>m.role==="assistant" && m.client_id===pair.assistantId);
  if(at<1 || initial.messages[at-1]?.client_id!==pair.userId ||
      initial.messages.slice(at+1).some(m=>m.role!=="assistant" ||
        !(m.meta?.core_generation_failed || m.meta?.segment2_agenda_bridge_failed ||
          m.meta?.segment2_analysis || m.meta?.segment2_bridge_question))) return false;
  attempted.add(head.session_id);
  return true;
}

// Resolve only identities carried by the replacement, never by text or proximity alone.
export function analysisLineage(s:POJUSessionState, mid:string) {
  const i=s.messages.findIndex(m=>m.role==="assistant" && m.client_id===mid);
  const user=s.messages[i-1], ids=s.messages[i]?.meta?.m1_retry_assistant_ids;
  if(!ids?.length || user?.role!=="user" || !user.client_id ||
      ids.some(id=>!id || s.messages.some(m=>m.client_id===id))) return;
  return {source:user.client_id, ids:[mid,...ids]};
}

export function reusableAnalysis<T extends {
  session_id:string; assistant_message_id:string; source_turn_id:string|null;
  status:string; analysis_id:string; attempt_id:string;
}>(s:POJUSessionState, mid:string, index:Record<string,T>): T|undefined {
  const chain=analysisLineage(s,mid);
  if(!chain) return index[mid];
  let latest:T|undefined, pending:T|undefined;
  for(const id of chain.ids) {
    const r=index[id];
    if(!r || r.session_id!==s.session_id || r.assistant_message_id!==id ||
        r.source_turn_id!==chain.source || !r.attempt_id) continue;
    if(r.status==="available" && r.analysis_id) return r;
    if(r.status==="pending") pending ??= r;
    latest ??= r;
  }
  return pending ?? latest;
}
