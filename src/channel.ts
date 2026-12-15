import type {Context} from "./approvals.ts";
import {bot,botId,notify,privateOwner} from "./bot.ts";
import {safeDraft,structured} from "./triage.ts";
import {seal,unseal} from "./vault.ts";
import {finishJob,postMessage,startJob,stock,telegramMedia,type Idea,type Job,type Media} from "./channel-media.ts";

type Target={id:string; label:string};
type Draft={target:Target; expires:number; version:number; preview:number; text:string;
  ideas:Idea[]; used:number[]; media?:Media; prompt?:number; job?:Job; photo:number; video:number};
const id=()=>crypto.randomUUID().replaceAll("-","");
const record=(c:Context,k:string)=>c.prefix+"editor:"+k;
const targetId=(c:Context)=>c.store.env.RELAY_CHANNEL_ID || "";
const configured=(c:Context)=>/^-100[1-9]\d{4,12}$/.test(targetId(c)) && Number.isSafeInteger(Number(targetId(c))) && !!c.store.env.RELAY_CHANNEL_BRIEF?.trim();
const button=(action:string,text:string,key:string,v:number)=>({text,callback_data:["pub",action,key,v].join(".")});
const newDraft=(target:Target,ideas:Idea[]):Draft=>({target,ideas,expires:Date.now()+86400000,
  version:1,preview:0,text:"",used:[],photo:0,video:0});

async function target(c:Context):Promise<Target>{
  if(!configured(c))throw Error("Channel setup missing");
  const channel=targetId(c);
  const chat=await bot(c,"getChat",{chat_id:channel});
  if(chat.type!=="channel" || String(chat.id)!==channel)throw Error("Not a channel");
  const label=chat.username?"@"+chat.username:chat.title;
  if(!safeDraft(label))throw Error("Invalid channel name");
  return {id:channel,label};
}
async function canPublish(c:Context,d:Draft){
  const current=await target(c);
  if(d.target.id!==current.id || d.target.label!==current.label)return false;
  for(const user of [c.owner,botId(c)]){
    const member=await bot(c,"getChatMember",{chat_id:current.id,user_id:Number(user)});
    if(String(member.user?.id)!==user || !(member.status==="creator" ||
       (member.status==="administrator" && member.can_post_messages===true)))return false;
  }
  return true;
}

// One encrypted record per proposal. Closed records contain no copy or media.
// Every transition compares the exact previous ciphertext before replacing it.
async function save(c:Context,key:string,old:string,d?:Draft){
  const k=record(c,key);
  const value=d?JSON.stringify({expires:d.expires,busy:!!d.job,box:await seal(c.store.env.RELAY_VAULT_KEY!,k,d)}):
    JSON.stringify({expires:JSON.parse(old).expires,closed:true});
  await c.check();
  if(!old)return c.store.stmt("INSERT OR IGNORE INTO state(key,value) VALUES(?,?) RETURNING key",k,value).first();
  return c.store.stmt("UPDATE state SET value=? WHERE key=? AND value=? RETURNING key",value,k,old).first();
}
async function load(c:Context,key:string){
  const k=record(c,key),old=await c.store.get(k);
  const obj=old && JSON.parse(old);
  if(!obj?.box || obj.expires<=Date.now())return;
  const d=await unseal<Draft>(c.store.env.RELAY_VAULT_KEY!,k,obj.box);
  if(d.target.id!==targetId(c) || d.expires<=Date.now())return;
  return {d,old};
}

const fields=["angle","body","query","visual"];
const schema={type:"object",additionalProperties:false,required:["ideas"],properties:{ideas:{type:"array",items:{
  type:"object",additionalProperties:false,required:fields,properties:Object.fromEntries(fields.map(f=>[f,{type:"string"}]))
}}}};
async function plan(c:Context,topic:string,count:1|3){
  const {store:s}=c,env=s.env;
  const dest=await target(c);
  if(!env.OPENAI_API_KEY || !env.RELAY_AI_MODEL)throw Error("No editorial model");
  const memory=c.prefix+"topics:"+dest.id,previous=await s.get(memory);
  const recent=previous?await unseal<string[]>(env.RELAY_VAULT_KEY!,memory,previous):[];
  const today=new Date(Date.now()+18000000).toISOString().slice(0,10);
  await c.check();
  const result=await structured(env,c.signal,"editorial",schema,
    "You are the channel's editor. Write exactly count distinct original, ready-to-publish posts for the given brief, topic and date. Follow the brief's language and voice, default Uzbek Latin. Avoid recent angles. Vary formats, for example one practical tutorial, one discussion prompt and one useful case analysis. Give concrete value in the first line, short paragraphs and a natural next step. Never invent personal experiences, customer stories, claims, prices, numbers, endorsements or news. Use only supplied facts. No markdown or placeholder text. Each idea has angle (short hook under 100 characters), body (plain text up to 900 characters), query (2–5 generic English words for stock media; no private details), visual (English art direction for a distinct editorial photograph).",
    {brief:env.RELAY_CHANNEL_BRIEF!.slice(0,3500),topic,count,today,recent},9500);
  const ideas:Idea[]=result.ideas;
  if(!Array.isArray(ideas) || ideas.length!==count || new Set(ideas.map(x=>x.angle)).size!==count ||
    ideas.some(x=>!safeDraft(x.angle) || x.angle.length>150 || !safeDraft(x.body) || x.body.length>1024 ||
      !safeDraft(x.query) || x.query.length>100 || !safeDraft(x.visual)))throw Error("Invalid editorial response");
  const key=id(),d=newDraft(dest,ideas);
  if(count===1)await firstPreview(c,key,d);
  else{
    d.text=dest.label+" · "+today+"\n\n"+ideas.map((a,i)=>(i+1)+". "+a.angle).join("\n\n")+"\n\nQaysi postni ko‘rib chiqamiz?";
    d.preview=await notify(c,d.text,{reply_markup:{inline_keyboard:[
      ideas.map((_,i)=>button("pick"+i,(i+1)+"-post",key,1)),[button("cancel","Bekor qilish",key,1)]
    ]}});
  }
  await save(c,key,"",d);
  await s.set(memory,await seal(env.RELAY_VAULT_KEY!,memory,[...ideas.map(x=>x.angle),...recent].slice(0,21))).run();
}

async function firstPreview(c:Context,key:string,d:Draft){
  // Automatic stock lookup is separately opt-in: only generic keywords go
  // to the stock service. Never auto-start paid image generation.
  if(c.store.env.RELAY_AUTO_PHOTO==="1" && c.store.env.PEXELS_API_KEY){
    try{
      d.media=await stock(c,"photo",d.ideas[0].query,d.photo++);
      await notify(c,"Media manbasi · "+d.media.credit);
      await preview(c,key,d);
      return;
    }catch{
      await c.check();
      delete d.media;
    }
  }
  await preview(c,key,d);
}

async function preview(c:Context,key:string,d:Draft,image?:Blob){
  const b=(action:string,text:string)=>button(action,text,key,d.version);
  const rows=[[b("publish","Tasdiqlab joylash · "+d.target.label.slice(0,32))],
    [b("edit","Tahrirlash / fayl qo‘shish"),b("web","Manba topish")]];
  if(c.store.env.PEXELS_API_KEY)rows.push([b("photo","Rasm izlash"),b("video","Video izlash")]);
  rows.push([b("art","AI rasm yaratish"),...(d.media || image?[b("plain","Mediani olib tashlash")]:[])]);
  rows.push([b("cancel","Bekor qilish")]);
  d.text=d.ideas[0].body;
  if(!safeDraft(d.text) || d.text.length>1024)throw Error("Invalid post");
  const m=await postMessage(c,c.owner,d.text,{inline_keyboard:rows},d.media,image);
  if(!privateOwner(c,m) || !Number.isInteger(m.message_id) || (m.caption??m.text)!==d.text)throw Error("Preview failed");
  const file=telegramMedia(m);
  if((image || d.media) && (!file || file.kind!==(image?"photo":d.media?.kind) ||
    (!image && d.media?.unique && file.unique!==d.media.unique)))throw Error("Media mismatch");
  if(file)d.media={...file,credit:image?"AI":d.media?.credit};
  d.preview=m.message_id;
}

async function publish(c:Context,key:string,old:string,d:Draft){
  const allowed=await canPublish(c,d).catch(()=>false);
  if(!allowed){
    await notify(c,"Kanal yoki nashr ruxsatlari o‘zgargan. Post joylanmadi.");
    return;
  }
  if(d.expires<=Date.now() || !await save(c,key,old))return;
  // No retries on uncertain delivery. Use only the pinned destination and
  // the text and Telegram file ID from the approved private preview.
  if(d.expires<=Date.now() || d.target.id!==targetId(c))return;
  let ok=false;
  try{
    const posted=await postMessage(c,d.target.id,d.text,undefined,d.media);
    ok=posted?.chat?.type==="channel" && String(posted.chat.id)===d.target.id && Number.isInteger(posted.message_id);
  }catch{}
  await c.store.audit("channel_post",ok?"sent":"unknown");
  await notify(c,ok?"Post joylandi · "+d.target.label:"Natija noma’lum. Kanalni tekshiring. Avtomatik qayta yuborilmaydi.");
}

async function interact(c:Context,cb:any,m:any,match:RegExpExecArray){
  const [,action,key,version]=match;
  const item=await load(c,key);
  if(!item)return;
  const {d,old}=item;
  if(d.version!==Number(version))return;
  if(cb){
    if(m.message_id!==d.preview || (m.caption??m.text)!==d.text ||
      telegramMedia(m)?.unique!==d.media?.unique || telegramMedia(m)?.kind!==d.media?.kind)return;
    await bot(c,"answerCallbackQuery",{callback_query_id:cb.id}).catch(()=>{});
  }else if(!d.prompt || d.prompt!==m.reply_to_message.message_id)return;
  if(action==="cancel"){
    if(await save(c,key,old))await notify(c,"Bekor qilindi. Kanalga joylanmadi.");
    return;
  }
  if(d.ideas.length>1){
    if(!/^pick[0-2]$/.test(action))return;
    const index=Number(action.at(-1));
    if(d.used.includes(index))return;
    const child=id(),draft=newDraft(d.target,[d.ideas[index]]);
    await firstPreview(c,child,draft);
    d.used.push(index);
    if(await save(c,key,old,d))await save(c,child,"",draft);
    return;
  }
  if(d.job || (d.prompt && action!=="reply"))return;
  if(action==="publish")return publish(c,key,old,d);
  if(action==="edit"){
    d.prompt=await notify(c,"Shu xabarga javoban yangi matn (1–1024 belgi), rasm, video yoki fayl yuboring. Fayl izohi matnni almashtiradi.\npub.reply."+key+"."+version,{reply_markup:{force_reply:true}});
    await save(c,key,old,d);
    return;
  }
  const idea=d.ideas[0];
  if(action==="reply"){
    const file=telegramMedia(m),body=(m.caption??m.text??(file?idea.body:"")).trim();
    if(!safeDraft(body) || body.length>1024 || m.media_group_id){
      await notify(c,"Bitta fayl yoki 1–1024 belgili matnni tahrirlash so‘roviga reply qiling.");
      return;
    }
    if(file)d.media=file;
    idea.body=body;
    delete d.prompt;
  }else if(action==="plain")delete d.media;
  else if(action==="photo" || action==="video"){
    d.media=await stock(c,action,idea.query,d[action]++);
    await notify(c,"Media manbasi · "+d.media.credit);
  }else if(action==="web" || action==="art"){
    d.job=await startJob(c,action,idea);
    if(await save(c,key,old,d))await notify(c,action==="art"?"Rasm tayyorlanyapti.":"Manbalar tekshirilyapti.");
    return;
  }else return;
  d.version++;
  await preview(c,key,d);
  await save(c,key,old,d);
}

export async function channelAction(c:Context,cb:any,m:any){
  const command=!cb && !m.reply_to_message && /^\/(ideas|post|channel)(?:\s+([\s\S]*))?$/i.exec(m.text?.trim());
  const match=cb?/^pub\.(pick[0-2]|publish|cancel|edit|plain|photo|video|art|web)\.([a-f0-9]{32})\.(\d+)$/.exec(cb.data):
    /^pub\.(reply)\.([a-f0-9]{32})\.(\d+)$/.exec(m.reply_to_message?.text?.split("\n").at(-1));
  if(!command && !match)return false;
  if(command && (!Number.isSafeInteger(m.date) || m.date<c.since))return true;
  try{
    if(!configured(c))await notify(c,"Kanal rejimi o‘chiq. Shaxsiy sozlamalarda kanal ID va tahririyat brifini kiriting.");
    else if(command){
      const op=command[1].toLowerCase();
      if(op==="channel")await notify(c,(await target(c)).label+"\n/ideas — 3 ta taklif\n/post mavzu — tayyor post\nRasm, video yoki manba tanlang. Post faqat tasdiqlash tugmasi orqali joylanadi.");
      else await plan(c,(command[2]||"").slice(0,1000),op==="post"?1:3);
    }else if(match)await interact(c,cb,m,match);
  }catch{
    await c.check();
    await notify(c,"Amal yakunlanmadi. Kanal holatini tekshiring. Hech qanday post takroran yuborilmaydi.");
  }
  return true;
}

// Reuse the authenticated inbox poll. Schedules only create private ideas.
// Pending background jobs yield to normal monitoring while still running.
export async function channelTick(c:Context){
  const {store:s,prefix}=c;
  await s.stmt("DELETE FROM state WHERE key GLOB ? AND json_extract(value,'$.expires')<=?",prefix+"editor:*",Date.now()).run();
  if(!configured(c))return false;
  const next=await s.stmt("SELECT key FROM state WHERE key GLOB ? AND json_extract(value,'$.busy')=1 ORDER BY key LIMIT 1",prefix+"editor:*").first();
  if(next){
    const key=next.key.split(":").at(-1),item=await load(c,key);
    if(!item){
      await s.stmt("DELETE FROM state WHERE key=?",next.key).run();
    }else if(item.d.job){
      const {d,old}=item;
      try{
        const output=await finishJob(c,d.job!);
        if(!output)return false;
        if(output.body)d.ideas[0].body=output.body;
        delete d.job;
        d.version++;
        await preview(c,key,d,output.image);
        await save(c,key,old,d);
      }catch{
        const original=await load(c,key);
        if(!original || original.old!==old)return false;
        delete original.d.job;
        if(await save(c,key,old,original.d))await notify(c,"Material tayyorlanmadi. Avvalgi qoralama saqlandi. Boshqa variantni tanlang.");
      }
      return true;
    }
  }
  const hour=s.env.RELAY_CHANNEL_HOUR;
  if(!hour || !/^([01]?\d|2[0-3])$/.test(hour))return false;
  const now=new Date(Date.now()+18000000),date=now.toISOString().slice(0,10);
  const days=(s.env.RELAY_CHANNEL_DAYS||"1,2,3,4,5,6,7").split(",").map(Number);
  if(now.getUTCHours()<Number(hour) || !days.includes(now.getUTCDay()||7))return false;
  const daily=prefix+"daily:"+targetId(c);
  const claimed=await s.stmt("INSERT INTO state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value<>excluded.value RETURNING key",daily,date).first();
  if(!claimed)return false;
  try{await plan(c,"",3);}
  catch{
    await c.check();
    await s.audit("channel_ideas","failed");
    await notify(c,"Bugungi takliflar tayyorlanmadi. Qayta urinish uchun /ideas yozing.");
  }
  return true;
}
