import type {POJUSessionState} from "../types";
import type {AuthoritativeSessionEnvelope} from "./types";

type Saved = {id:string; ticket:string; revision:number; expires:number; committed:boolean};
type Reply = {ok:boolean; action?:Record<string,unknown>; schema?:string; ticket?:string;
  revision?:number; envelope?:AuthoritativeSessionEnvelope; session?:POJUSessionState};
const url = "/api/poju/chat";
const marker = (id:string) => "poju.interview.v1."+id;
export function hasCheckpoint(id:string) {
  try { return typeof indexedDB !== "undefined" && globalThis.localStorage.getItem(marker(id)) === "1"; }
  catch {return false;}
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
  if (!hasCheckpoint(id)) return [];
  const db=await openJournal();
  try {
    const tx=db.transaction("turns","readwrite");
    const expired=await tx.store.index("expiry").getAllKeys(IDBKeyRange.upperBound(Date.now()));
    for(const key of expired) await tx.store.delete(key);
    const current:Saved[]=await tx.store.index("session").getAll(id);
    await tx.done;
    return current.sort((a,b)=>b.revision-a.revision || Number(b.committed)-Number(a.committed));
  } finally {db.close();}
}

async function journal(row:Saved) {
  const db=await openJournal();
  try {
    const tx=db.transaction("turns","readwrite",{durability:"strict"});
    const older:Saved[]=await tx.store.index("session").getAll(row.id);
    const key=(s:Saved)=>[s.id,s.ticket.split(".")[0]];
    if (row.committed) for(const old of older) {
      if(old.revision<=row.revision) await tx.store.delete(key(old));
    }
    if (!older.some(s=>s.committed && s.revision>row.revision))
      await tx.store.put(row,key(row));
    await tx.done;
    globalThis.localStorage.setItem(marker(row.id),"1");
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
  catch {result=await request(row,"commit");}
  if(!result.ok) return result;
  if(result.envelope?.session_id!==row.id || result.envelope?.revision!==row.revision)
    throw new Error("preview_invalid_receipt");
  if(!row.committed) await journal({...row,committed:true});
  return result;
}

export async function acceptCandidate(id:string,ticket:string,revision:number,expiry:string) {
  const row={id,ticket,revision,expires:Date.parse(expiry),committed:false};
  if(!Number.isSafeInteger(revision)||!Number.isFinite(row.expires)) throw new Error("preview_invalid_candidate");
  await journal(row);
  const result=await settle(row);
  if(!result.ok) throw new Error("preview_commit_rejected");
  return result;
}

export async function recoverCheckpoint(session:POJUSessionState):Promise<Reply|undefined> {
  for(const row of await rows(session.session_id)) {
    if(row.committed && row.revision < (session.session_revision??0)) continue;
    const result=await settle(row);
    if(result.ok) return result;
  }
}

export async function checkpointForTurn(id:string,revision:number) {
  const saved=await rows(id);
  if(!saved.length) return;
  if(saved.some(row=>!row.committed && row.revision>=revision))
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
