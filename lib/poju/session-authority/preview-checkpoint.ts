import type {POJUSessionState} from "../types";
import type {AuthoritativeSessionEnvelope} from "./types";

type Saved = {id:string; ticket:string; revision:number; expires:number; committed:boolean};
type Reply = {ok:boolean; wasPending?:boolean; retryInFlight?:boolean; retryAssistant?:string; action?:Record<string,unknown>; schema?:string; ticket?:string;
  revision?:number; envelope?:AuthoritativeSessionEnvelope; session?:POJUSessionState};
const url = "/api/poju/chat";
const marker = (id:string) => "poju.interview.v1."+id;
// Discovery hint only. A verified receipt still requires the signed ticket and server CAS.
const known = new Set<string>();
const witness = (row:Saved) => row.ticket.split(".",1)[0];
// If promotion fails, the durable pending ticket remains replayable after reload.
// Remember only its MAC in this tab; never cache a session or grant authority.
const verified = new Map<string,string>();
export function isCheckpointQuota(error:unknown) {
  return typeof error==="object" && error!==null && "name" in error &&
    error.name==="QuotaExceededError";
}
export function hasCheckpoint(id:string) {
  if(known.has(id)) return true;
  try { return typeof indexedDB !== "undefined" && globalThis.localStorage.getItem(marker(id)) === "1"; }
  catch {return false;}
}

// Only for a server-verified, already journalled turn. Never mask ownership or CAS errors.
export async function mirrorVerifiedCheckpoint(
  session:POJUSessionState, mirror:(s:POJUSessionState)=>Promise<POJUSessionState>,
) {
  try { return await mirror(session); }
  catch(error) {
    if(!isCheckpointQuota(error)) throw error;
    console.warn("[poju] verified checkpoint retained; local mirror at quota");
    return session;
  }
}

async function openJournal() {
  const {openDB} = await import("idb");
  return openDB("poju-preview-intake-v1",1,{upgrade(db){
    const store=db.createObjectStore("turns");
    store.createIndex("session","id");
    store.createIndex("expiry","expires");
  }});
}
async function rows(id:string):Promise<Saved[]> {
  if(typeof indexedDB==="undefined") return [];
  const db=await openJournal();
  try {
    // Reads must still work at quota, including when the legacy marker never landed.
    const current:Saved[]=await db.getAllFromIndex("turns","session",id);
    const live=current.filter(row=>row.expires>Date.now());
    if(live.length) known.add(id);
    for(const row of live) if(verified.get(id)===witness(row)) row.committed=true;
    return live.sort((a,b)=>b.revision-a.revision || Number(b.committed)-Number(a.committed));
  } finally {db.close();}
}

async function journal(row:Saved) {
  const db=await openJournal();
  try {
    const tx=db.transaction("turns","readwrite",{durability:"strict"});
    // Observe abort even when the individual request fails first.
    void tx.done.catch(()=>{});
    try {
      const expired=await tx.store.index("expiry").getAllKeys(IDBKeyRange.upperBound(Date.now()));
      for(const key of expired) await tx.store.delete(key);
      const older:Saved[]=await tx.store.index("session").getAll(row.id);
      const key=(s:Saved)=>[s.id,witness(s)];
      if (older.some(s=>s.committed && s.revision>row.revision))
        throw new Error("preview_reload_required");
      // Enqueue the replacement before deleting anything: put can throw synchronously.
      await tx.store.put(row,key(row));
      if (row.committed) for(const old of older) {
        if(old.revision<=row.revision && witness(old)!==witness(row)) await tx.store.delete(key(old));
      }
      await tx.done;
    } catch(error) {
      try {tx.abort();} catch { /* transaction already finished */ }
      throw error;
    }
    known.add(row.id);
    try {globalThis.localStorage.setItem(marker(row.id),"1");}
    catch { /* IndexedDB is durable. The optional hint may be unavailable. */ }
  } finally {db.close();}
}

async function request(row:Saved,op:string,fields:Record<string,unknown>={}):Promise<Reply> {
  const response=await fetch(url,{method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({preview_op:op,session:{session_id:row.id},expected_revision:row.revision,
      preview_ticket:row.ticket,...fields})});
  if(response.status===403) return {ok:false};
  if(!response.ok) throw new Error("preview_receipt_unavailable");
  return response.json();
}

async function settle(row:Saved):Promise<Reply> {
  let result:Reply;
  try {result=await request(row,"commit");}
  catch {
    try {result=await request(row,"commit");}
    catch {throw new Error("preview_reload_required");}
  }
  if(!result.ok) return result;
  if(result.envelope?.session_id!==row.id || result.envelope?.revision!==row.revision)
    throw new Error("preview_invalid_receipt");
  if(!row.committed) {
    try {
      await journal({...row,committed:true});
      verified.delete(row.id);
    } catch(error) {
      if(error instanceof Error && error.message==="preview_reload_required") throw error;
      // CAS already succeeded. An aborted local compaction must not undo the reply.
      verified.set(row.id,witness(row));
      console.warn("[poju] receipt verified; checkpoint compaction deferred");
    }
  }
  return result;
}

export async function acceptCandidate(id:string,ticket:string,revision:number,expiry:string,
  retrySave?:()=>Promise<boolean>) {
  const row={id,ticket,revision,expires:Date.parse(expiry),committed:false};
  if(!Number.isSafeInteger(revision)||!Number.isFinite(row.expires)) throw new Error("preview_invalid_candidate");
  for(;;) {
    try { await journal(row); break; }
    catch(error) {
      if(!isCheckpointQuota(error) || !retrySave) throw error;
      if(!(await retrySave())) throw new DOMException("Checkpoint save cancelled","AbortError");
    }
  }
  const result=await settle(row);
  if(!result.ok) throw new Error("preview_commit_rejected");
  return result;
}

export async function recoverCheckpoint(session:POJUSessionState):Promise<Reply|undefined> {
  for(const row of await rows(session.session_id)) {
    if(row.revision < (session.session_revision??0)) continue;
    const result=await settle(row);
    if(result.ok) return {...result,wasPending:!row.committed};
  }
}

export async function checkpointForTurn(id:string,revision:number) {
  const saved=await rows(id);
  if(!saved.length) {
    if(hasCheckpoint(id)) throw new Error("preview_reload_required");
    return;
  }
  if(saved.some(row=>row.revision>revision || (!row.committed && row.revision===revision)))
    throw new Error("preview_reload_required");
  const current=saved.find(row=>row.revision===revision && row.committed);
  if(!current) throw new Error("preview_reload_required");
  return current.ticket;
}

export async function previewReviewAction(session:POJUSessionState,event?:Record<string,unknown>):Promise<Reply> {
  const last=session.messages.at(-1);
  const row=(await rows(session.session_id)).find(v=>v.committed && v.revision===session.session_revision);
  if(!row || last?.role!=="assistant" || !last.client_id) return {ok:false};
  const result=await request(row,event?"confirm":"status",{assistant:last.client_id,content:last.content,event});
  if(event && result.ok && result.ticket && result.revision===row.revision+1)
    return acceptCandidate(row.id,result.ticket,result.revision,session.expires_at);
  return result;
}
