import type {Context} from "./approvals.ts";

export const privateOwner=(c:Context,m:any)=>m?.chat?.type==="private" && String(m.chat.id)===c.owner;
export const botId=(c:Context)=>c.store.env.RELAY_BOT_TOKEN!.split(":")[0];

export async function bot(c:Context,method:string,body:object){
  await c.check();
  const upload=body instanceof FormData;
  const r=await fetch("https://api.telegram.org/bot"+c.store.env.RELAY_BOT_TOKEN+"/"+method,{
    method:"POST",redirect:"error",headers:upload?{}:{"Content-Type":"application/json"},signal:c.signal,body:upload?body:JSON.stringify(body)
  });
  if(!r.ok)throw Error("Bot unavailable");
  const data:any=await r.json();
  if(!data.ok)throw Error("Bot unavailable");
  return data.result;
}
export async function notify(c:Context,text:string,extra:object={}){
  const m=await bot(c,"sendMessage",{chat_id:c.owner,text,protect_content:true,link_preview_options:{is_disabled:true},...extra});
  if(!privateOwner(c,m) || !Number.isInteger(m.message_id) || m.text!==text)throw Error("Preview mismatch");
  return m.message_id as number;
}
