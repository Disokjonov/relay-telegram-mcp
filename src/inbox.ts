import {Fault,validChat} from "./policy.ts";
import type {Store,Env} from "./db.ts";
import {dispatchRead,withSession} from "./telegram.ts";
import {seal,unseal} from "./vault.ts";
import {offer,poll,type Context} from "./approvals.ts";
import {identity,readBatch,type Dialog} from "./inbox-telegram.ts";
import {channelTick} from "./channel.ts";
import {decide} from "./triage.ts";

type Config={revision:string; fp:string; bot:string; generation:string; since:number};
type Scan={cursor:string|null; anchor:string; queue:Dialog[]};
const configKey="inbox_config";
const botId=(env:Env)=>/^([1-9]\d+):[\w-]+$/.exec(env.RELAY_BOT_TOKEN || "")?.[1];
const ready=(env:Env)=>!!botId(env) && /^[a-f0-9]{64}$/i.test(env.RELAY_VAULT_KEY||"");
export const purgeInbox=(s:Store)=>s.stmt("DELETE FROM state WHERE key='inbox_config' OR key GLOB 'inbox:*'");

export async function inboxStatus(s:Store){
  const raw=await s.get(configKey);
  const cfg=raw && JSON.parse(raw);
  return {ready:ready(s.env),active:!!cfg && ready(s.env) && cfg.revision===await s.revision() &&
    cfg.fp===await s.digest && cfg.bot===botId(s.env)};
}
export async function configureInbox(s:Store,f:URLSearchParams){
  if(f.get("action")==="inbox_off"){
    await purgeInbox(s).run();
    return;
  }
  const fp=await s.digest,revision=await s.revision();
  if(!fp || !ready(s.env) || (await s.status()).access_mode!=="all" || f.get("session")!==fp ||
    f.get("revision")!==revision || f.get("confirm")!=="approve_only")throw new Fault("Check inbox setup and all-chat access",409);
  const cfg:Config={fp,revision,bot:botId(s.env)!,generation:crypto.randomUUID(),since:Math.floor(Date.now()/1000)};
  await s.db.batch([purgeInbox(s),s.set(configKey,JSON.stringify(cfg))]);
}

async function scan(c:Context,cfg:Config,aliases:string[]){
  const {store:s,prefix,invoke}=c;
  const key=prefix+"scan",secret=s.env.RELAY_VAULT_KEY!;
  const saved=await s.get(key);
  const scan:Scan=saved?await unseal<Scan>(secret,key,saved):{cursor:"",anchor:"",queue:[]};
  const save=async()=>{
    const data=await seal(secret,key,scan);
    await c.check();
    await s.set(key,data).run();
  };
  const terms=[...aliases,...(s.env.RELAY_WORK_TERMS||"").toLowerCase().split(",").map(x=>x.trim()).filter(Boolean)];
  let processed=0,alerts=0,fallback=false;
  // One stable history window per chat. Drain older pages before advancing
  // the high-water mark. Newer messages stay above the mark for the next pass.
  for(let step=0;step<6 && processed<3;step++){
    if(!scan.queue.length){
      if(scan.cursor===null){scan.cursor="";await save();break;}
      await c.check();
      const page=await dispatchRead(invoke,"dialog_page",{cursor:scan.cursor,anchor:scan.anchor,limit:60,inbox:true},new Set(),{});
      if(page.next_cursor===scan.cursor)throw Error("Cursor stalled");
      scan.cursor=page.next_cursor;
      scan.anchor=page.rows.find((r:Dialog)=>r.chat_id===scan.cursor?.split(".")[1])?.ref || "";
      const rows:Dialog[]=page.rows.filter((r:Dialog)=>validChat(r.chat_id) && r.ref!=="self" &&
        !["user:"+cfg.bot,"user:"+c.owner,"user:777000"].includes(r.chat_id) && r.top>0 && (!r.date || r.date>=cfg.since));
      if(rows.length){
        const marks=await s.stmt("SELECT key,value FROM state WHERE key IN ("+rows.map(()=>"?").join(",")+")",
          ...rows.map(d=>prefix+"seen:"+d.chat_id)).all();
        const seen=new Map<string,number>(marks.results.map((r:any)=>[r.key,Number(r.value)]));
        scan.queue=rows.filter(d=>d.top>(seen.get(prefix+"seen:"+d.chat_id) || 0));
      }
      await save();
      continue;
    }
    const d=scan.queue[0],mark=prefix+"seen:"+d.chat_id;
    const floor=Number(await s.get(mark));
    await c.check();
    let batch;
    try{batch=await readBatch(invoke,d,c.owner,cfg.since,floor);}
    catch(e){
      // A removed/inaccessible chat must not starve the rest of the list.
      scan.queue.shift();
      await save();
      await s.audit("inbox_history","retry_next_pass");
      throw e;
    }
    processed++;
    await c.check();
    const result=await decide(s.env,batch.sources,batch.lines,terms,c.signal);
    fallback ||= result.fallback;
    for(const source of batch.sources){
      const decision=result.alerts.get(source.id);
      if(!decision)continue;
      if(await offer(c,source,decision))alerts++;
      // Checkpoint on the next tick via the per-message deduplication keys.
      if(alerts>=3)return {processed,alerts,fallback};
    }
    if(batch.before)d.before=batch.before;
    else{
      await c.check();
      await s.set(mark,String(d.top)).run();
      scan.queue.shift();
    }
    await save();
    if(alerts || result.fallback || result.modeled)break;
  }
  return {processed,alerts,fallback};
}

export async function runInbox(s:Store,signal:AbortSignal,session=withSession){
  const raw=await s.get(configKey);
  if(!raw || !ready(s.env))throw new Fault("Inbox disabled",409);
  const cfg:Config=JSON.parse(raw);
  const lifetime=new AbortController();
  signal=AbortSignal.any([signal,lifetime.signal]);
  const check=async()=>{
    signal.throwIfAborted();
    const current=await s.stmt(`SELECT 1 AS ok WHERE
      (SELECT value FROM state WHERE key='inbox_config')=? AND
      (SELECT value FROM state WHERE key='enabled')=? AND
      (SELECT value FROM state WHERE key='all_session')=? AND
      (SELECT value FROM state WHERE key='revision')=? AND
      NOT EXISTS(SELECT 1 FROM state WHERE key=?)`,
      raw,cfg.fp,cfg.fp,cfg.revision,"revoked:"+cfg.fp).first();
    if(!current || cfg.fp!==await s.digest || cfg.bot!==botId(s.env))throw new Fault("Inbox permission changed",403);
    signal.throwIfAborted();
  };
  await check();
  await s.throttle("inbox",12);
  const prefix="inbox:"+cfg.generation+":";
  const lease=prefix+"lease",now=Date.now(),until=String(now+30000);
  const held=await s.stmt("INSERT INTO state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE CAST(value AS INTEGER)<? RETURNING key",lease,until,now).first();
  if(!held)throw new Fault("Inbox busy",409);
  try{
    await s.stmt("DELETE FROM state WHERE key GLOB ? AND json_extract(value,'$.expires')<=?",prefix+"card:*",now).run();
    return await session(s.env,async invoke=>{
      const me=await identity(invoke);
      const c={store:s,invoke,owner:me.id,signal,prefix,check,since:cfg.since};
      const updates=await poll(c);
      if(updates)return {updates};
      if(await channelTick(c))return {updates,editor:true};
      return {updates,...await scan(c,cfg,me.aliases)};
    },15500);
  }finally{
    lifetime.abort();
    await s.stmt("DELETE FROM state WHERE key=? AND value=?",lease,until).run();
  }
}
