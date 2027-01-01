import "server-only";
import {failedIntakePair, rewindIntake} from "./interview-retry";
import { gzipSync, gunzipSync } from "node:zlib";
import { signAuthorityDomain, verifyAuthorityDomain } from "../decision-authority/server/signing";
import { toAuthoritativeEnvelope } from "./lifecycle";


import type { POJUSessionState } from "../types";
import { d2AuthoritativeEvidenceFingerprint } from "../decision-intake/light-interview-freeze-handoff";
import { callQaGptLunaJson } from "../qa-gpt-luna/call-json";
import { hasCompleteReview } from "../decision-intake/interview-review-display";
import { createLightInterviewReviewTurn } from "../decision-intake/light-interview-review-turn";
import {
  canAcceptExistingAnswer, createLightInterviewDeliveryPolicyHook,
  lightInterviewNeedAllowedByCurrentGaps,
} from "../decision-intake/light-interview-delivery-readiness";
import {
  projectLightInterviewGroundedWrites, volunteeredWritesAllowedForOrdinaryTurn,
  mergeLightInterviewVolunteeredWrites, attachVolunteeredBindingsToAnswerSource,
  validateLightInterviewD1Correction,
} from "../decision-intake/light-interview-evidence";
import type { AdaptiveTurnTestHooks } from "../decision-intake/adaptive-turn";
import type { D2ConfirmClickEvent } from "../decision-intake/light-interview-freeze-handoff";
import { assertRecordAllowsIntake, commitAuthoritativeSessionUpdate, requireAuthoritativeSession } from "./lifecycle";
import { SERVER_SESSION_CONTENT_POLICY, applyServerOwnedSessionFields } from "./privacy-boundary";
import {getSessionAuthorityStore} from "./store";
import type { AuthoritativeChatAbort, AuthoritativeChatSuccess } from "./chat";

export type InterviewServices = Required<Pick<AdaptiveTurnTestHooks,
  "lightInterviewPrimaryE1" | "lightInterviewDeliveryPolicy" |
  "lightInterviewD1Candidate" | "lightInterviewReviewUpdate">>;

type Turn = AuthoritativeChatSuccess | AuthoritativeChatAbort;
type Run = (services?: InterviewServices) => Promise<Turn>;

// Per-request controller. Never retained after the request.
type Draft = NonNullable<Parameters<typeof commitAuthoritativeSessionUpdate>[0]["preview"]>;
function createInterview(draft: Draft, modelLed: boolean) {
  let freezeKey: string | undefined;
  let owner: { id: string; generation: number } | undefined;
  let busy = false;
  const review = createLightInterviewReviewTurn({
    persistFreeze: async (previous, next, key, expected) => {
      if (!busy || !owner || !expected ||
          owner.id !== previous.session_id || expected.session_revision == null) {
        throw new Error("preview_freeze_unbound");
      }
      const receipt = await commitAuthoritativeSessionUpdate({
        preview: draft,
        sessionId: owner.id,
        expectedRevision: expected.session_revision,
        expectedGeneration: owner.generation,
        snapshot: next,
        last_committed_turn_id: key,
      });
      freezeKey = key;
      // Private draft only. No receipt is published until the separate durable CAS.
      const head = receipt;
      if (head.revision !== receipt.revision ||
          head.session_generation !== owner.generation ||
          head.last_committed_turn_id !== key) throw new Error("preview_freeze_receipt_mismatch");
      return { committed: true, session: applyServerOwnedSessionFields(next, head) };
    },
  });

  async function run(session: POJUSessionState, generation: number, turn: Run): Promise<Turn> {
    const id = session.session_id;
    if (busy || (owner && (owner.id !== id || owner.generation !== generation))) {
      throw new Error("preview_interview_unavailable");
    }
    const prior = review.currentCommittedSession();
    if (prior?.pending_answer_resolution?.final_review_c_bind) {
      const history = session.messages.slice(0, -1);
      if (session.messages.at(-1)?.role !== "user" ||
          d2AuthoritativeEvidenceFingerprint({ ...session, messages: history }) !==
            d2AuthoritativeEvidenceFingerprint(prior) ||
          JSON.stringify(session.pending_answer_resolution) !== JSON.stringify(prior.pending_answer_resolution) ||
          JSON.stringify(session.decision_understanding?.last_sent_question) !==
            JSON.stringify(prior.decision_understanding?.last_sent_question) ||
          JSON.stringify(session.decision_understanding?.budget) !==
            JSON.stringify(prior.decision_understanding?.budget)) {
        throw new Error("preview_pending_authority_mismatch");
      }
    }
    owner = { id, generation };
    busy = true;
    let accepted = false;
    try {
      const reviewProposal: import("../decision-intake/light-interview-delivery-readiness").ReviewProposal = {};
      const result = await turn({
        lightInterviewPrimaryE1: { modelLed, reviewProposal, lunaCaller: callQaGptLunaJson, allowOutputCorrection: true },
        lightInterviewDeliveryPolicy: createLightInterviewDeliveryPolicyHook(),
        lightInterviewD1Candidate: {
          canAcceptExistingAnswer,
          projectGroundedWrites: projectLightInterviewGroundedWrites,
          volunteeredWritesAllowed: volunteeredWritesAllowedForOrdinaryTurn,
          mergeVolunteeredWrites: mergeLightInterviewVolunteeredWrites,
          attachVolunteeredBindings: attachVolunteeredBindingsToAnswerSource,
          needAllowedByCurrentGaps: lightInterviewNeedAllowedByCurrentGaps,
          validateD1Correction: validateLightInterviewD1Correction,
        },
        lightInterviewReviewUpdate: review,
      });
      if (result.ok) {
        const topic = reviewProposal.dilemma;
        const last = result.session.messages.at(-1);
        const source = result.session.messages.at(-2);
        const prior = session.dilemma_analysis;
        if (modelLed && topic && last?.role==="assistant" && last.client_id &&
            source?.role==="user" && source.client_id && source.content.includes(topic.quote) &&
            !last.is_rejected && !source.is_rejected && !last.meta?.m1_fail_closed &&
            !last.meta?.m1_persist_error && last.meta?.m1_outcome!=="intake_warned" &&
            !failedIntakePair(result.session) && result.session.decision_context &&
            (prior ? topic.state==="changed" && prior.question!==topic.question : topic.state==="clear")) {
          result.session.dilemma_analysis={version:(prior?.version??0)+1,
            source:source.client_id,assistant:last.client_id,question:topic.question,quote:topic.quote,
            ...(topic.proposal ? {proposal:topic.proposal} : {})};
        } else if (prior) result.session.dilemma_analysis=prior;
        if (modelLed) {
          // Empty is intentional: this interview has no per-turn analysis.
          const ids=new Set(session.dilemma_assistants ?? []);
          if (prior) ids.add(prior.assistant);
          if (result.session.dilemma_analysis) ids.add(result.session.dilemma_analysis.assistant);
          result.session.dilemma_assistants=[...ids];
        }
        const receipt = await review.acceptCommitted({
          session: result.session,
          revision: result.envelope.revision,
        });
        if (!receipt.ok) throw new Error(receipt.reason);
        accepted = true;
      }
      return result;
    } finally {
      if (!accepted) review.discardStaging();
      busy = false;
    }
  }

  function button() {
    if (busy || !owner) return null;
    const current = review.currentReview();
    const action = current && review.nextClickActionId();
    if (!current || !action) return null;
    return {
      type: "confirm_and_generate_report" as const,
      session_id: owner.id,
      review_id: current.review_id,
      review_revision: current.review_revision,
      confirmation_action_id: action,
    };
  }

  async function click(event: Omit<D2ConfirmClickEvent, "occurred_at">) {
    if (busy || !owner || event?.session_id !== owner.id) {
      throw new Error("preview_interview_unavailable");
    }
    busy = true;
    try {
      return await review.confirmAndPrepare({ ...event, occurred_at: new Date().toISOString() });
    } finally {
      busy = false;
    }
  }
  return { run, button, click,
    restore(session: POJUSessionState, generation: number, state: ReturnType<typeof review.exportPreviewState>) {
      owner = {id: session.session_id, generation};
      if (state) review.restorePreviewState(session, state);
    },
    checkpoint: review.exportPreviewState, freezeKey: () => freezeKey, snapshot: review.currentCommittedSession };
}

type Interview = ReturnType<typeof createInterview>;
export type WebsiteRunner = Interview["run"] & {draft:Draft; retry:boolean};
const domain = "poju-interview-preview-v1";
type Candidate = {
  scope: string; generation: number; prior: string | null; turn: string;
  session: POJUSessionState; review: ReturnType<Interview["checkpoint"]>;
  dialogue?: 2;
  legacyAnalysisThrough?: number;
  retry?:true;
  action: ReturnType<Interview["button"]>; schema?: string;
};
type RequestBody = {
  session: POJUSessionState; user_message?: string|null; expected_revision?: number | null; client_turn_id?: string | null;
  preview_ticket?: string; preview_op?: "commit"|"status"|"confirm"|"retry"; attachment?:unknown;
  assistant?: unknown; content?: unknown; event?: unknown;
};
function ensure(condition: unknown): asserts condition {
  if (!condition) throw new Error("interview_authority_mismatch");
}

// Only the browser holds the signed checkpoint. The server stores its MAC inside
// the same CAS as the privacy shell. Authenticate before decompressing.
function seal(value: Candidate) {
  const bytes = Buffer.from(JSON.stringify(value));
  ensure(bytes.length <= 12_000_000);
  const data = gzipSync(bytes).toString("base64url");
  ensure(data.length <= 2_000_000);
  return signAuthorityDomain(domain, data) + "." + data;
}
function open(ticket: string): Candidate {
  const [sig, data, ...rest] = ticket.split(".");
  ensure(!rest.length && /^[0-9a-f]{64}$/.test(sig) && data &&
    data.length <= 2_000_000 && verifyAuthorityDomain(domain, data, sig));
  return JSON.parse(gunzipSync(Buffer.from(data,"base64url"), {maxOutputLength:12_000_000}).toString());
}

// Browser-private text must be authenticated before an explicit analysis retry.
export async function verifiedDilemmaRetry(req: Request, ticket:string, id:string, assistant:string, source:string) {
  const saved=open(ticket);
  const head=await requireAuthoritativeSession(id);
  const {previewScope}=await import("./preview-scope");
  const scope=await previewScope(req);
  const topic=saved.session.dilemma_analysis;
  ensure(scope && saved.scope===scope && head.interview_preview?.scope===scope &&
    head.interview_preview.witness===ticket.split(".")[0] && head.session_generation===saved.generation &&
    saved.session.session_id===id && saved.session.session_revision===head.revision &&
    head.session_snapshot.unlock_status==="unlocked" && !head.interview_preview.retrying &&
    !head.interview_preview.editing && head.last_committed_turn_id===saved.turn && !saved.schema);
  const rows=saved.session.messages;
  const index=rows.findIndex(m=>m.role==="assistant" && !m.is_rejected && m.client_id===assistant);
  ensure(index>0 && rows[index-1].role==="user" && rows[index-1].client_id===source);
  if (!topic) {
    ensure(index < (saved.legacyAnalysisThrough ?? rows.length));
    return saved.session;
  }
  ensure(topic.assistant===assistant && topic.source===source);
  // Replay only the original context, never later answers as if known then.
  return {...saved.session,messages:rows.slice(0,index+1)};
}

// A streamed candidate is provisional. Start only the winning signed turn,
// after browser journaling and CAS. Never block the primary response.
export async function awaitDilemmaReceipt(id:string, ticket:string, revision:number) {
  for (const delay of [120,260,520,1000,1800,3000]) {
    await new Promise(resolve=>setTimeout(resolve,delay));
    const head=await requireAuthoritativeSession(id);
    if (head.revision>=revision) return head.lifecycle_status==="active" &&
      head.interview_preview?.analysisWitness===ticket.split(".")[0];
  }
  return false;
}

export async function websiteInterview(req: Request, body: RequestBody, stream: boolean) {
  if (process.env.VERCEL_ENV !== "production" && !body.preview_op && !body.preview_ticket) return;
  const id = body.session.session_id;
  const record = await requireAuthoritativeSession(id);
  const stamp = record.interview_preview;
  if (!stamp) {
    ensure(!body.preview_op && !body.preview_ticket);
    return;
  }
  const {previewScope} = await import("./preview-scope");
  const scope = await previewScope(req);
  ensure(scope && scope === stamp.scope && record.content_policy === SERVER_SESSION_CONTENT_POLICY &&
    Date.parse(record.expires_at) > Date.now());
  ensure(record.session_snapshot.unlock_status === "unlocked");
  const generation = record.session_generation;
  const ticket = body.preview_ticket;
  const saved = ticket ? open(ticket) : null;
  if (saved) ensure(saved.scope === scope && saved.session.session_id === id &&
    saved.generation === generation && saved.session.expires_at === record.expires_at);
  const witness = ticket?.split(".")[0];
  const matches = (head: typeof record) => Boolean(saved && witness &&
    head.interview_preview?.witness === witness && head.interview_preview.scope === scope &&
    head.session_generation === generation && head.revision === saved.session.session_revision &&
    head.last_committed_turn_id === saved.turn);
  if (body.preview_op === "commit") {
    ensure(!stream && saved && witness && saved.session.session_revision === body.expected_revision);
    let head = record;
    if (!matches(head)) {
      ensure(Boolean(stamp.retrying) === Boolean(saved.retry));
      ensure(saved.prior === stamp.witness && saved.session.session_revision === record.revision + 1);
      await assertRecordAllowsIntake(record, record.revision, Date.now());
      try {
        head = await commitAuthoritativeSessionUpdate({
          sessionId:id, expectedRevision:record.revision, expectedGeneration:generation,
          snapshot:saved.session, last_committed_turn_id:saved.turn,
          preview:{scope,prior:stamp.witness,witness,prepareOnly:false},
        });
      } catch {
        head = await requireAuthoritativeSession(id);
      }
    }
    ensure(matches(head));
    const failed = failedIntakePair(saved.session);
    const retryAssistant = !head.interview_preview?.retrying && !saved.schema && !saved.action &&
      !saved.review && failed?.userId === saved.turn ? failed.assistantId : undefined;
    return { reply:{ok:true, retryAssistant, retryInFlight:!!head.interview_preview?.retrying, envelope:toAuthoritativeEnvelope(head), schema:saved.schema,
      session:saved.schema ? undefined : applyServerOwnedSessionFields(saved.session,head)} };
  }
  if (stream) await assertRecordAllowsIntake(record,body.expected_revision??null,Date.now());
  ensure(record.revision === body.expected_revision);
  if (stamp.witness) ensure(saved && matches(record));
  else ensure(!saved && !record.last_committed_turn_id);
  ensure(!stamp.retrying);
  if (saved?.schema) {
    ensure(!stream && body.preview_op === "status" && record.lifecycle_status === "frozen");
    return {reply:{ok:true, schema:saved.schema}};
  }
  await assertRecordAllowsIntake(record,record.revision,Date.now());
  const draft = { scope, prior:stamp.witness, witness:null, prepareOnly:true };
  // Pinned by the first signed browser checkpoint, never by request flags.
  ensure(!saved || saved.dialogue === undefined || saved.dialogue === 2);
  const modelLed = !saved || saved.dialogue === 2;
  const live = createInterview(draft, modelLed);
  if (saved) live.restore(saved.session, generation, saved.review);
  const legacyAnalysisThrough=saved ? saved.legacyAnalysisThrough ?? saved.session.messages.length : 0;
  const base = {scope,generation,prior:stamp.witness,...(modelLed ? {dialogue:2 as const,legacyAnalysisThrough} : {})};
  const retry = body.preview_op === "retry";
  if (body.preview_op && !retry) {
    ensure(!stream && saved && saved.action && !stamp.editing);
    if (modelLed) ensure(hasCompleteReview(saved.session));
    const last = saved.session.messages.at(-1);
    ensure(last?.role === "assistant" && last.client_id && last.client_id === body.assistant &&
      last.content === body.content);
    if (body.preview_op === "status") return {reply:{ok:true,action:saved.action}};
    ensure(body.preview_op === "confirm" && body.event &&
      JSON.stringify(saved.action) === JSON.stringify(body.event));
    const result = await live.click(saved.action);
    const session = live.snapshot();
    const turn = live.freezeKey();
    ensure(result.ok && turn && session && session.decision_context?.status === "final" &&
      session.session_revision === record.revision+1);
    return {reply:{ok:true, ticket:seal({...base,turn,session,review:null,action:null,
      schema:result.binding.reportSchemaVersion}), revision:session.session_revision}};
  }

  const turn = body.client_turn_id?.trim();
  ensure(stream && turn && !req.signal.aborted);
  if (retry) {
    ensure(saved && !saved.review && !saved.action && !stamp.editing && !body.attachment);
    const pair = failedIntakePair(saved.session);
    const replay = rewindIntake(saved.session);
    ensure(pair && replay && pair.userId === turn && turn === saved.turn &&
      pair.assistantId === body.assistant && pair.text === body.user_message);
    body.session = replay;
  } else if (saved) {
    ensure(!saved.session.messages.some(m=>m.client_id === turn));
    // A duplicate with a new client id must use the same retry fence.
    const failure = failedIntakePair(saved.session);
    ensure(typeof body.user_message === "string" && body.user_message.trim());
    ensure(!failure || failure.text.trim() !== body.user_message.trim());
    // All historical content/authority comes from the signed browser copy.
    body.session = saved.session;
    if (saved.action && !stamp.editing) {
      // Revoke the old click BEFORE interpretation. A retry can still use the
      // signed baseline, but only a committed replacement can issue a new action.
      const fenced = await getSessionAuthorityStore().compareAndSetDetailed(
        id, record.revision, {...record, interview_preview:{...stamp,editing:true}},
        {intakeCommit:true,nowIso:new Date().toISOString()});
      ensure(fenced.ok);
    }
  } else {
    const initial = body.session;
    ensure(!initial.dilemma_assistants && !initial.dilemma_analysis && !initial.decision_blueprint && !initial.pending_intake_control &&
      !initial.last_answer_event && !initial.adaptive_ask_plan && !initial.intake_ask_plan &&
      !initial.decision_context_versions?.length && !initial.freeze_bound_report_jobs?.length &&
      !initial.pending_decision_report_job_id && !initial.dc_ledger &&
      !initial.dc_freeze_receipts?.length && !initial.decision_context && !initial.decision_understanding &&
      !initial.pending_answer_resolution && !initial.confirmation_events?.length &&
      !initial.intake_answer_sources?.length);
    // A welcome bubble is local chrome, never an authority source.
    initial.messages = initial.messages.filter(m=>m.role==="user" && m.client_id===turn);
    ensure(initial.messages.length <= 1 && (!initial.messages.length ||
      initial.messages[0].content === body.user_message));
    initial.unlock_status=record.session_snapshot.unlock_status;
    initial.unlock_via=record.session_snapshot.unlock_via;
  }
  const run: WebsiteRunner = Object.assign(async (
    session: POJUSessionState, gen:number, call:Run,
  ):Promise<Turn> => {
    ensure(gen === generation && session.session_id === id);
    if (retry) {
      // Same-revision single winner, bound to the current signed head. Never
      // time out an uncertain execution into another paid call.
      const claim = await getSessionAuthorityStore().compareAndSetDetailed(
        id, record.revision, {...record,interview_preview:{...stamp,retrying:true}},
        {intakeCommit:true,nowIso:new Date().toISOString()});
      ensure(claim.ok);
    }
    const previous = session.decision_blueprint ? structuredClone(session) : undefined;
    const result = await live.run(session, gen, call);
    if (!result.ok) return result;
    ensure(!result.idempotent && result.envelope.revision === record.revision+1 &&
      result.session.decision_context?.status !== "final");
    const action = !modelLed || hasCompleteReview(result.session) ? live.button() : null;
    const reviewState = live.checkpoint();
    const failure = failedIntakePair(result.session);
    if (previous && failure?.userId === turn && !action && !reviewState &&
        previous.messages.at(-1)?.client_id === turn &&
        JSON.stringify(previous.decision_context) === JSON.stringify(result.session.decision_context)) {
      // Keep the exact pre-interpretation control plane and budget. The failure
      // is still visible until the authenticated retry begins.
      result.session = {...previous, session_revision:result.envelope.revision,
        last_interaction_at:result.session.last_interaction_at,
        messages:[...previous.messages,result.session.messages.at(-1)!]};
    }
    if (retry && saved) {
      const prior = saved.session.messages.at(-1)!;
      const replacement = result.session.messages.at(-1)!;
      ensure(replacement.role==="assistant" && replacement.client_id &&
        result.session.messages.at(-2)?.client_id===turn && prior.client_id && replacement.meta);
      replacement.meta={...replacement.meta,
        m1_retry_assistant_ids:[prior.client_id,...(prior.meta?.m1_retry_assistant_ids ?? [])]};
    }
    result.previewTicket = seal({...base,session:result.session,turn,action,review:reviewState,
      ...(retry ? {retry:true as const} : {})});
    return result;
  },{draft,retry});
  return { run };
}
