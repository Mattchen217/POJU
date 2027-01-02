import {hasCompleteReview} from "./decision-intake/interview-review-display";
import type { POJUSessionState } from "./types";
import {indexPersonalFeatureLocalByMessage,listPersonalFeatureLocalBySession} from "./decision-intake/personal-feature-analysis-local-store";
import {reusableAnalysis} from "./session-authority/interview-retry";

// Resolve only local, delivered records for this owner, session, version and user turn.
export async function deliveredReadings(session:POJUSessionState) {
  const topic=session.dilemma_analysis;
  if (!topic) return [];
  const index=indexPersonalFeatureLocalByMessage(await listPersonalFeatureLocalBySession(session.session_id));
  return [...new Set([...(session.dilemma_assistants??[]),topic.assistant])].flatMap(mid=>{
    const i=session.messages.findIndex(m=>m.role==="assistant" && !m.is_rejected && m.client_id===mid);
    const user=session.messages[i-1];
    const doc=reusableAnalysis(session,mid,index);
    if (!doc || doc.session_id!==session.session_id || !doc.analysis_id || doc.status!=="available" ||
        user?.role!=="user" || !user.client_id || doc.source_turn_id!==user.client_id ||
        (topic.assistant===mid && (topic.source!==user.client_id ||
          (doc.book && (doc.book.version!==topic.version || doc.book.question!==topic.question))))) return [];
    return [{mid,doc}];
  });
}

// A profile index entry alone does not guarantee that the reader can open it.
export function portraitReadable(state:POJUSessionState,profileId:string,
  stored?:NonNullable<POJUSessionState["matrix_payload"]>["user_profile"]) {
  const matrix=state.matrix_payload;
  const usable=(profile:typeof stored)=>!!profile?.birth && !!profile.bazi &&
    [profile.bazi.yearPillar,profile.bazi.monthPillar,profile.bazi.dayPillar,profile.bazi.hourPillar]
      .every(p=>typeof p==="string" && !!p.trim());
  return !!((matrix?.profile_id && (!profileId || profileId===matrix.profile_id) &&
    matrix.structured && usable(matrix.user_profile)) || (profileId && usable(stored)));
}

export function journey(state:POJUSessionState,portrait:boolean,reading:boolean) {
  const delivered=!!state.main_delivery_done;
  // Read-only progress. A complete review starts confirmation, never authorizes generation.
  const latest=state.messages.at(-1);
  const frozen=!!state.decision_blueprint && state.decision_context?.status==="final";
  const reviewing=hasCompleteReview(state) && !!state.decision_context &&
    latest?.role==="assistant" && !latest.is_rejected && !latest.meta?.m1_fail_closed &&
    state.pending_intake_control?.status!=="pending" && state.pending_answer_resolution?.status!=="pending";
  const collected=delivered || frozen || reviewing;
  const clear=!!state.dilemma_analysis;
  const start=state.messages.findIndex(x=>x.client_id===state.dilemma_analysis?.assistant);
  const details=start>=0 && state.messages.some((m,i)=>i>start && m.role==="user" && !m.is_rejected &&
    state.dilemma_analysis && m.client_id!==state.dilemma_analysis.source);
  const birth=!!(portrait || state.birth_submitted_in_session || state.selected_stored_profile_id || state.matrix_payload?.user_profile?.birth);
  return {done:[birth,
    portrait,clear,reading,collected,delivered],
    current:delivered?0:collected?6:clear?(reading||details?5:4):!birth?1:!portrait?2:3};
}
