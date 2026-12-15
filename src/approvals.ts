import {answerQuestion} from "./questions.ts";
import type {Store} from "./db.ts";
import {seal,unseal} from "./vault.ts";
import {safeDraft,type Decision,type Source} from "./triage.ts";
import {sendApproved,unchanged,type Invoke} from "./inbox-telegram.ts";

export type Context={since:number; store:Store; invoke:Invoke; owner:string; prefix:string; signal:AbortSignal; check:()=>Promise<void>};
type Card={source:Source; decision:Decision; nonce:string; expires:number; version:number;
  preview:number; prompt:number; text:string};
const privateOwner=(c:Context,m:any)=>m?.chat?.type==="private" && String(m.chat.id)===c.owner;
const botId=(c:Context)=>c.store.env.RELAY_BOT_TOKEN!.split(":")[0];

async function bot(c:Context,method:string,body:object){
  await c.check();
  const r=await fetch("https://api.telegram.org/bot"+c.store.env.RELAY_BOT_TOKEN+"/"+method,{
    method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},signal:c.signal,body:JSON.stringify(body)
  });
  if(!r.ok)throw Error("Bot unavailable");
  const data:any=await r.json();
  if(!data.ok)throw Error("Bot unavailable");
  return data.result;
}
async function notify(c:Context,text:string,extra:object={}){
  const m=await bot(c,"sendMessage",{chat_id:c.owner,text,protect_content:true,link_preview_options:{is_disabled:true},...extra});
  if(!privateOwner(c,m) || !Number.isInteger(m.message_id) || m.text!==text)throw Error("Preview mismatch");
  return m.message_id as number;
}
const clean=(s:string)=>s.replace(/[\r\n\u202a-\u202e\u2066-\u2069]/gu," ").slice(0,160);
async function preview(c:Context,id:string,card:Card){
  const {source:s,decision:d,version:v}=card;
  const key=id+"."+v;
  const buttons=[];
  if(safeDraft(d.draft))buttons.push([{text:"Tasdiqlab yuborish",callback_data:"send."+key}]);
  buttons.push([{text:d.draft?"Tahrirlash":"Javob yozish",callback_data:"edit."+key},
    {text:"O‘tkazib yuborish",callback_data:"skip."+key}]);
  const header=clean(s.title)+" ("+s.chat+") · #"+s.id+"\n"+clean(s.sender)+"\n";
  const tail="\n\n"+d.reason+"\n\n"+(d.draft?"Yuboriladigan javob\n"+d.draft:"Javob uchun ma’lumot yetarli emas.");
  let quote=s.text;
  if((header+quote+tail).length>4096){
    await notify(c,quote,{entities:[{type:"blockquote",offset:0,length:quote.length}]});
    quote="Asl xabar yuqorida · #"+s.id;
  }
  card.text=header+quote+tail;
  const entities=[{type:"blockquote",offset:header.length,length:quote.length}];
  if(d.draft)entities.push({type:"pre",offset:card.text.length-d.draft.length,length:d.draft.length});
  card.preview=await notify(c,card.text,{entities,reply_markup:{inline_keyboard:buttons}});
}

async function encode(c:Context,key:string,card:Card){
  return JSON.stringify({expires:card.expires,box:await seal(c.store.env.RELAY_VAULT_KEY!,key,card)});
}
// Compare the entire prior ciphertext. Old callbacks, double taps and a racing
// edit or skip cannot claim the same approval even across Worker instances.
async function replace(c:Context,key:string,old:string,card?:Card){
  const next=card?await encode(c,key,card):JSON.stringify({expires:JSON.parse(old).expires,closed:true});
  await c.check();
  return c.store.stmt("UPDATE state SET value=? WHERE key=? AND value=? RETURNING key",next,key,old).first();
}
export async function offer(c:Context,s:Source,d:Decision){
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(c.prefix+s.chat+":"+s.id));
  const id=[...new Uint8Array(bytes,0,16)].map(b=>b.toString(16).padStart(2,"0")).join("");
  const key=c.prefix+"card:"+id;
  if(await c.store.get(key))return false;
  const nonce=new DataView(crypto.getRandomValues(new Uint8Array(8)).buffer).getBigInt64(0) || 1n;
  const card:Card={source:s,decision:d,expires:Date.now()+86400000,nonce:String(nonce),version:1,preview:0,prompt:0,text:""};
  await preview(c,id,card);
  await c.check();
  await c.store.stmt("INSERT OR IGNORE INTO state(key,value) VALUES(?,?)",key,await encode(c,key,card)).run();
  return true;
}

async function handle(c:Context,u:any){
  const cb=u.callback_query,m=cb?.message ?? u.message;
  if(!privateOwner(c,m) || String((cb || m).from?.id)!==c.owner)return;
  // A standalone owner question has no transition into the approval flow.
  // Replies to editing prompts must keep their existing version/ID checks.
  if(!cb && !m.reply_to_message){
    if(!m.text?.trim() || m.forward_origin || m.via_bot || m.is_automatic_forward ||
      !Number.isSafeInteger(m.date) || m.date<c.since)return;
    let answer:string;
    try{answer=await answerQuestion(c,m.text.trim(),m.date);}
    catch{
      await c.check();
      answer="Chatni tekshirib bo‘lmadi. Birozdan so‘ng qayta urinib ko‘ring.";
    }
    await notify(c,answer,{reply_parameters:{message_id:m.message_id,allow_sending_without_reply:true}});
    return "question";
  }
  if(cb && String(m.from?.id)!==botId(c))return;
  if(!cb && String(m.reply_to_message?.from?.id)!==botId(c))return;
  const match=cb?/^(send|edit|skip)\.([a-f0-9]{32})\.(\d+)$/.exec(cb.data):
    /^(reply)\.([a-f0-9]{32})\.(\d+)$/.exec(m.reply_to_message?.text?.split("\n").at(-1));
  if(!match)return;
  const [,action,id,version]=match;
  const key=c.prefix+"card:"+id,old=await c.store.get(key);
  const envelope=old && JSON.parse(old);
  if(!envelope?.box || envelope.expires<=Date.now())return;
  const card=await unseal<Card>(c.store.env.RELAY_VAULT_KEY!,key,envelope.box);
  if(card.version!==Number(version) || card.expires<=Date.now())return;
  if(cb){
    if(card.preview!==m.message_id || card.text!==m.text)return;
    await bot(c,"answerCallbackQuery",{callback_query_id:cb.id}).catch(()=>{});
  }else if(!card.prompt || card.prompt!==m.reply_to_message.message_id)return;

  if(action==="skip"){
    if(await replace(c,key,old))await notify(c,"O‘tkazib yuborildi. Javob yuborilmadi.");
    return;
  }
  if(action==="edit"){
    if(card.prompt)return;
    card.prompt=await notify(c,"Yangi javobni shu xabarga reply qilib yozing. Keyin qayta tasdiqlang.\nreply."+id+"."+version,
      {reply_markup:{force_reply:true}});
    await replace(c,key,old,card);
    return;
  }
  if(action==="reply"){
    const text=m.text?.trim();
    if(!safeDraft(text)){
      await notify(c,"1–1500 belgili oddiy matn yozing va avvalgi so‘rovga reply qiling.");
      return;
    }
    card.decision.draft=text;
    card.prompt=0;
    card.version++;
    await preview(c,id,card);
    await replace(c,key,old,card);
    return;
  }
  if(card.prompt || !safeDraft(card.decision.draft))return;
  await c.check();
  const valid=await unchanged(c.invoke,card.source,c.owner).catch(()=>false);
  if(card.expires<=Date.now() || !await replace(c,key,old))return;
  if(!valid){
    await c.store.audit("inbox_reply","stale");
    await notify(c,"Asl xabarni tasdiqlab bo‘lmadi yoki unga javob berilgan. Yuborilmadi.");
    return;
  }
  // The durable claim is irreversible, even on a timeout or lost response.
  // Never replay an uncertain write. Only the stored peer, source and draft
  // reach MTProto. Neither MCP input nor the bot can supply a destination.
  await c.check();
  if(card.expires<=Date.now())return;
  let sent=false;
  try{await sendApproved(c.invoke,card.source,card.decision.draft,card.nonce);sent=true;}catch{}
  await c.store.audit("inbox_reply",sent?"sent":"unknown");
  await notify(c,sent?"Javob yuborildi.":"Yetkazilgani tasdiqlanmadi. Asl chatni tekshiring. Avtomatik takrorlanmaydi.");
}

export async function poll(c:Context){
  const key=c.prefix+"offset";
  // Telegram may choose a new random update ID after a week of silence.
  const last=JSON.parse(await c.store.get(key)||"null");
  const offset=last && Date.now()-last.at<6*86400000?last.offset:0;
  const updates=await bot(c,"getUpdates",{offset,timeout:0,limit:5,allowed_updates:["message","callback_query"]});
  let handled=0;
  for(const u of updates){
    if(!Number.isSafeInteger(u.update_id) || u.update_id<offset)continue;
    // Reserve a fresh request budget for expensive lookups. Unprocessed
    // updates stay on Telegram until we acknowledge their specific offsets.
    if(handled && u.message?.text && !u.message.reply_to_message &&
      privateOwner(c,u.message) && String(u.message.from?.id)===c.owner)break;
    const outcome=await handle(c,u);
    await c.check();
    await c.store.set(key,JSON.stringify({offset:u.update_id+1,at:Date.now()})).run();
    handled++;
    if(outcome==="question")break;
  }
  return handled;
}
