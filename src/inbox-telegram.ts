import bigInt from "big-integer";
import {Api} from "telegram/tl";
import {dispatchRead,inputPeer,peerKey} from "./telegram.ts";
import type {Source,Line} from "./triage.ts";

export type Invoke=(request:any)=>Promise<any>;
export type Dialog={chat_id:string; title:string; ref:string; top:number; date:number; before?:number};

export async function identity(invoke:Invoke){
  const [me]=await invoke(new Api.users.GetUsers({id:[new Api.InputUserSelf()]}));
  if(!me?.self || me.bot || !/^[1-9]\d+$/.test(String(me.id)))throw Error("Session unavailable");
  return {id:String(me.id),aliases:[me.username,me.firstName,me.lastName].filter(Boolean).map((x:string)=>x.toLowerCase())};
}

function history(id:string,ref:string,offsetId=0,limit=30) {
  return new Api.messages.GetHistory({peer:inputPeer(id,ref),offsetId,offsetDate:0,addOffset:0,limit,maxId:0,minId:0,hash:bigInt.zero});
}
const inChat=(m:any,chat:string)=>m.className==="Message" && m.peerId && peerKey(m.peerId)===chat;
const senderId=(m:any)=>peerKey(m.fromId || m.peerId);
const mine=(m:any,owner:string)=>m.out || senderId(m)==="user:"+owner;

export async function readBatch(invoke:Invoke,d:Dialog,owner:string,since:number,floor:number) {
  const response=await invoke(history(d.chat_id,d.ref,d.before ?? (d.top===2147483647?0:d.top+1)));
  const rows=response.messages.filter((m:any)=>m.peerId && peerKey(m.peerId)===d.chat_id && m.id<=d.top);
  const messages=rows.filter((m:any)=>inChat(m,d.chat_id));
  const lines:Line[]=messages.filter((m:any)=>!m.noforwards && !m.ttlPeriod).map((m:any)=>({id:m.id,date:m.date,text:String(m.message||""),
    mine:!!mine(m,owner),replyTo:m.replyTo?.replyToMsgId || 0})).reverse();
  const sources:Source[]=[];
  for(const m of messages){
    if(m.id<=floor || m.date<since || mine(m,owner) || !m.message?.trim() || m.noforwards || m.ttlPeriod)continue;
    if(lines.some(l=>l.mine && l.replyTo===m.id))continue;
    const id=senderId(m);
    const user=response.users?.find((u:any)=>"user:"+u.id===id);
    const sender=[user?.firstName,user?.lastName].filter(Boolean).join(" ") || id;
    sources.push({chat:d.chat_id,ref:d.ref,title:d.title,id:m.id,date:m.date,text:m.message,sender,
      senderId:id,mentioned:!!m.mentioned,edited:m.editDate || 0,
      replyToMe:lines.some(l=>l.mine && m.replyTo?.replyToMsgId===l.id)});
  }
  const oldest=rows.at(-1);
  const before=response.messages.length>=30 && oldest && oldest.id>floor+1 && oldest.date>=since ? oldest.id : undefined;
  if(before && before>=(d.before ?? d.top+1))throw Error("History did not advance");
  return {sources:sources.reverse(),lines,before};
}

// Resolve a message by ID, but also verify the peer (non-channel IDs are
// account-scoped). Never let a missing reply target turn into a plain send.
export async function unchanged(invoke:Invoke,s:Source,owner:string){
  const id=[new Api.InputMessageID({id:s.id})];
  const req=s.chat.startsWith("channel:")?
    new Api.channels.GetMessages({channel:new Api.InputChannel({channelId:bigInt(s.chat.split(":")[1]),accessHash:bigInt(s.ref)}),id}):
    new Api.messages.GetMessages({id});
  const result=await invoke(req);
  const m=result.messages?.find((row:any)=>inChat(row,s.chat) && row.id===s.id);
  if(!m || m.noforwards || m.ttlPeriod || mine(m,owner) || m.date!==s.date || (m.editDate || 0)!==s.edited ||
     m.message!==s.text || senderId(m)!==s.senderId)return false;
  const info=await dispatchRead(invoke,"telegram_get_chat_info",{chat_id:s.chat},new Set([s.chat]),{[s.chat]:s.ref});
  if(info.title!==s.title)return false;
  const latest=await invoke(history(s.chat,s.ref,0,100));
  return !latest.messages.some((x:any)=>inChat(x,s.chat) && mine(x,owner) && x.replyTo?.replyToMsgId===s.id);
}

export function sendApproved(invoke:Invoke,s:Source,draft:string,nonce:string){
  return invoke(new Api.messages.SendMessage({
    peer:inputPeer(s.chat,s.ref),replyTo:new Api.InputReplyToMessage({replyToMsgId:s.id}),
    message:draft,noWebpage:true,randomId:bigInt(nonce),
    ...(s.chat.startsWith("channel:")?{sendAs:new Api.InputPeerSelf()}:{})
  }));
}
