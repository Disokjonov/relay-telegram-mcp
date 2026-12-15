import {Fault} from "./policy.ts";
import {sessionDc,sessionFingerprint,type Secrets} from "./telegram.ts";
import {unseal} from "./vault.ts";
export type Env=Secrets & {
  RELAY_BOT_TOKEN?:string, RELAY_WORK_TERMS?:string, RELAY_AI_SCOPES?:string,
  RELAY_CHANNEL_ID?:string, RELAY_CHANNEL_BRIEF?:string, RELAY_CHANNEL_HOUR?:string,
  RELAY_CHANNEL_DAYS?:string, RELAY_IMAGE_MODEL?:string, RELAY_AUTO_PHOTO?:string, PEXELS_API_KEY?:string,
  OPENAI_API_KEY?:string, RELAY_AI_MODEL?:string,
  DB:any,RELAY_VAULT_KEY?:string,RELAY_OWNER_EMAIL?:string,RELAY_SITE_ORIGIN?:string};
export class Store {
  env:Env; db:any; digest:Promise<string>;
  constructor(env:Env){this.env=env;this.db=env.DB;this.digest=sessionFingerprint(env);}
  async loadSession(){
    if(!this.env.RELAY_VAULT_KEY)return;
    const active=await this.get("qr_active");
    if(!active)return;
    const stored=await unseal<Secrets>(this.env.RELAY_VAULT_KEY,"active-session",active);
    this.env={...this.env,...stored};
    this.digest=sessionFingerprint(this.env);
  }
  stmt(sql:string,...args:any[]){return this.db.prepare(sql).bind(...args);}
  async get(k:string){return (await this.stmt("SELECT value FROM state WHERE key=?",k).first())?.value??"";}
  set(k:string,v:string){return this.stmt("INSERT INTO state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",k,v);}
  async formToken(){
    await this.stmt("INSERT OR IGNORE INTO state(key,value) VALUES('form_token',?)",crypto.randomUUID()).run();
    return this.get("form_token");
  }
  async revision(){return this.get("revision");}
  async grants(){return (await this.stmt("SELECT id FROM grants ORDER BY id").all()).results.map((r:any)=>r.id);}
  async throttle(key:string,max:number){
    const minute=Math.floor(Date.now()/60000);
    const row=await this.stmt("INSERT INTO rate(key,window,count) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET window=excluded.window,count=CASE WHEN rate.window=excluded.window THEN rate.count+1 ELSE 1 END WHERE rate.window<>excluded.window OR rate.count<? RETURNING count",key,minute,max).first();
    if(!row) throw new Fault("Rate limit reached",429);
  }
  async status(){
    const dc=sessionDc(this.env)||2;
    const fp=await this.digest;
    const [enabled,probe,blocked,ids]=await Promise.all([this.get("enabled"),this.get("probe:"+dc),this.get("revoked:"+fp),this.grants()]);
    const all=!!fp && enabled===fp && blocked!=="yes" && await this.get("all_session")===fp;
    return {dc,access_mode:all?"all":"selected",transport:probe?JSON.parse(probe):{result:"untested"},session:!fp?"unconfigured":blocked==="yes"?"revoked":enabled===fp?"enabled":"disabled",allowed_chats:all?null:ids.length};
  }
  async audit(op:string,outcome:string){
    await this.db.batch([this.stmt("INSERT INTO audit(at,op,outcome) VALUES(?,?,?)",Date.now(),op,outcome),this.stmt("DELETE FROM audit WHERE id <= (SELECT coalesce(max(id),0)-500 FROM audit)")]);
  }
  async logs(){return (await this.stmt("SELECT at,op,outcome FROM audit ORDER BY id DESC LIMIT 40").all()).results;}
}
