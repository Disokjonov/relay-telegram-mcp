import {catalogPage} from "./access.ts";
import QRCode from "qrcode/lib/core/qrcode.js";
import {Store} from "./db.ts";
import {Fault,validChat} from "./policy.ts";
import {qrLogin,sessionFingerprint,validApi,telegramRead,type LoginState,type Secrets} from "./telegram.ts";
import {seal,unseal} from "./vault.ts";

const pendingKey="qr_pending";
const ttl=3*60*1000;
type Pending={api:Secrets; state:LoginState; deadline:number; token?:string; expires?:number; invalid?:boolean};
export const escapeHtml=(s:unknown)=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
export function qrImage(token:string) {
  const {modules}=QRCode.create("tg://login?token="+token,{errorCorrectionLevel:"M"});
  const path=[];
  for(let y=0;y<modules.size;y++)for(let x=0;x<modules.size;x++){
    if(modules.get(y,x))path.push("M"+(x+4)+" "+(y+4)+"h1v1h-1z");
  }
  return '<svg role="img" aria-label="Telegram login QR" width="264" height="264" viewBox="0 0 '+(modules.size+8)+' '+(modules.size+8)+'" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path fill="black" d="'+path.join("")+'"/></svg>';
}
export function qrScreen(title:string,content:string) {
  return '<!doctype html><html lang="uz"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+' · Relay</title><style>body{margin:0;background:#f2f5f9;color:#16253a;font:16px/1.55 system-ui}main{margin:2rem auto;padding:1.5rem;max-width:34rem;background:white;border:1px solid #ced8e3;border-radius:12px}h1{margin:.5rem 0;font-size:1.7rem}button{font:inherit;background:#155a91;border:0;padding:.55rem .85rem;border-radius:6px;color:white;margin:.6rem .4rem .6rem 0;cursor:pointer}input[type=password],input[type=text]{font:inherit;width:100%;box-sizing:border-box;padding:.45rem;border:1px solid #879bb1;border-radius:5px}label{display:block;margin-top:.7rem}a{color:#155a91}svg{display:block;max-width:100%;height:auto;margin:auto}ul{padding:0;list-style:none}.choice{border-top:1px solid #dde4ee;padding:.3rem 0}</style><main><a href="/">Relay paneliga qaytish</a><h1>'+title+'</h1>'+content+'</main></html>';
}
const form=(csrf:string,action:string,content:string)=>'<form action="/admin" method="post"><input type="hidden" name="csrf" value="'+escapeHtml(csrf)+'"><input type="hidden" name="action" value="'+action+'">'+content+'</form>';
const button=(label:string)=>'<button>'+label+'</button>';
export async function setupPage(store:Store,csrf:string) {
  const transport=(await store.status()).transport;
  if(transport.result!=="verified" || Date.now()-transport.at>86400000)
    return qrScreen("Transport tekshiruvi",'<p>Bosh sahifada <b>Test transport</b> tugmasini bosing. Muvaffaqiyatli tekshiruvdan keyin QR orqali ulanish ochiladi.</p>');
  if(!store.env.RELAY_VAULT_KEY)return qrScreen("Telegram’ni ulash","<p>Sessiyani saqlash uchun server maxfiy kaliti kerak.</p>");
  return qrScreen("Telegram’ni ulash",'<p>Telegram ilovasining API ma’lumotlarini bir marta kiriting. Ularni <a href="https://my.telegram.org/apps" target="_blank" rel="noopener noreferrer">my.telegram.org</a> sahifasidagi <b>API development tools</b> bo‘limidan olasiz.</p>'+
    form(csrf,"qr_start",'<label for="api-id">App api_id</label><input id="api-id" name="api_id" inputmode="numeric" type="text" required maxlength="10" autocomplete="off"><label for="api-hash">App api_hash</label><input id="api-hash" name="api_hash" type="password" required maxlength="32" autocomplete="off">'+button("QR-kod yaratish")));
}
export async function pendingPage(store:Store,csrf:string) {
  const wrapped=await store.get(pendingKey);
  if(!wrapped || !store.env.RELAY_VAULT_KEY)return setupPage(store,csrf);
  let p:Pending;
  try{p=await unseal(store.env.RELAY_VAULT_KEY,pendingKey,wrapped);}catch{return setupPage(store,csrf);}
  if(p.deadline<=Date.now()){
    await store.stmt("DELETE FROM state WHERE key=? AND value=?",pendingKey,wrapped).run();
    return setupPage(store,csrf);
  }
  if(p.state.password)return qrScreen("Telegram ikki bosqichli paroli",'<p>'+ (p.invalid?"Parol qabul qilinmadi. Qayta urinib ko‘ring.":"Telegram ikki bosqichli parolingizni so‘radi.") +'</p>'+form(csrf,"qr_finish",'<label for="password">Telegram paroli</label><input id="password" type="password" name="password" required maxlength="512" autocomplete="off">'+button("Tasdiqlash")));
  const cancel=form(csrf,"qr_cancel",button("Qaytadan boshlash"));
  const fresh=Boolean(p.token && (p.expires??0)*1000>Date.now());
  return qrScreen("Telegram QR-kodi",(fresh?'<p>Telefonda Telegram → <b>Settings → Devices → Link Desktop Device</b> orqali skanerlang va Telegram’da tasdiqlang.</p>'+qrImage(p.token!)+form(csrf,"qr_finish",button("Telegram’da tasdiqladim")):'<p>QR-kodning muddati tugadi. Agar uni skanerlab ulgurgan bo‘lsangiz, shu tugma tasdiqni tekshiradi.</p>'+form(csrf,"qr_finish",button("Tekshirish yoki yangi QR olish")))+cancel);
}
export async function loginAction(store:Store,op:string,f:URLSearchParams,login=qrLogin) {
  const secret=store.env.RELAY_VAULT_KEY;
  if(!secret)throw new Fault("QR storage is unavailable",503);
  const state=(await store.status()).session;
  if(state==="enabled" || state==="disabled")throw new Fault("Revoke the existing session before linking a different account",409);
  await store.throttle("qr_login",6);
  const old=await store.get(pendingKey);
  const rev=await store.revision();
  let pending:Pending;
  let password:string|undefined;
  if(op==="qr_start"){
    const transport=(await store.status()).transport;
    if(transport.result!=="verified" || Date.now()-transport.at>86400000)
      throw new Fault("Avval bosh sahifada Test transport tugmasini bosing",409);
    const id=f.get("api_id")?.trim()??"",hash=f.get("api_hash")?.trim()??"";
    if(!validApi(id,hash))throw new Fault("Telegram API ID yoki API hash formati xato");
    pending={api:{TG_API_ID:id,TG_API_HASH:hash},state:{dc:2},deadline:Date.now()+ttl};
  }else{
    if(!old)throw new Fault("QR-kodni qaytadan yarating",409);
    pending=await unseal<Pending>(secret,pendingKey,old);
    if(pending.deadline<=Date.now())throw new Fault("QR-kodni qaytadan yarating",409);
    if(pending.state.password){
      password=f.get("password")??"";
      if(!password || password.length>512)throw new Fault("Telegram parolini kiriting");
    }
  }
  const updated=await login(pending.api,pending.state,password);
  const gate="coalesce((SELECT value FROM state WHERE key='qr_pending'),'')=? AND coalesce((SELECT value FROM state WHERE key='revision'),'')=?";
  const write=(key:string,value:string)=>store.stmt("INSERT INTO state(key,value) SELECT ?,? WHERE "+gate+" ON CONFLICT(key) DO UPDATE SET value=excluded.value RETURNING key",key,value,old,rev);
  if(updated.kind==="success"){
    const connected={...pending.api,TG_SESSION:updated.session};
    const fp=await sessionFingerprint(connected);
    if(!fp || await store.get("revoked:"+fp))throw new Fault("Telegram sessiyasi yaroqsiz",409);
    const active=await seal(secret,"active-session",connected);
    const result=await store.db.batch([
      write("all_session",""),write("qr_active",active),write("enabled",fp),write("probe:"+updated.dc,JSON.stringify({result:"verified",at:Date.now()})),
      store.stmt("DELETE FROM grants WHERE "+gate,old,rev),
      write("revision",crypto.randomUUID()),
      store.stmt("DELETE FROM state WHERE key=? AND value=?",pendingKey,old)
    ]);
    if(!result[0]?.results?.length)throw new Fault("Ulanish sozlamalari o‘zgardi. Qayta urinib ko‘ring",409);
    return "connected";
  }
  pending.state={dc:updated.dc,session:updated.session,password:updated.kind==="password"};
  pending.token=updated.token;
  pending.expires=updated.expires;
  pending.invalid=updated.invalid;
  if(!await write(pendingKey,await seal(secret,pendingKey,pending)).first())throw new Fault("Ulanish sozlamalari o‘zgardi. Qayta urinib ko‘ring",409);
  return "pending";
}
export async function showChats(store:Store,read:typeof telegramRead,csrf:string,params=new URLSearchParams()) {
  if((await store.status()).session!=="enabled")throw new Fault("Telegram’ni ulang",409);
  const revision=await store.revision();
  const status=await store.status(),cursor=params.get("cursor")||"";
  const page=await catalogPage(store,read,cursor,30);
  if(revision!==await store.revision())throw new Fault("Sessiya o‘zgardi. Qayta urinib ko‘ring",409);
  const allowed=new Set(await store.grants()),all=status.access_mode==="all";
  const rows=page.dialogs.map((chat:any)=>{
    const id=escapeHtml(chat.chat_id);
    return '<li class="choice"><input type="hidden" name="shown" value="'+id+'"><label><input type="checkbox" name="chosen" value="'+id+'" '+(allowed.has(chat.chat_id)?"checked":"")+'> '+escapeHtml(chat.title)+' <small>'+escapeHtml(chat.type)+'</small></label></li>';
  }).join("");
  const next=page.next_cursor?'<a href="/choose-chats?cursor='+encodeURIComponent(page.next_cursor)+'">Keyingi sahifa</a>':"";
  const controls='<input type="hidden" name="cursor" value="'+escapeHtml(cursor)+'"><input type="hidden" name="revision" value="'+escapeHtml(revision)+'"><input type="hidden" name="session" value="'+escapeHtml(await store.digest)+'"><label><input type="radio" name="mode" value="all" '+(all?"checked":"")+'> Barcha chatlarga ruxsat berish</label><p>Hozirgi, arxivdagi va keyin qo‘shiladigan Telegram chatlarini o‘qishga ruxsat beradi.</p><label><input type="radio" name="mode" value="selected" '+(all?"":"checked")+'> Faqat belgilangan chatlar</label><ul>'+rows+'</ul>'+button("Ruxsatlarni saqlash");
  return qrScreen("Telegram chatlari",(params.has("saved")?'<p role="status">Ruxsatlar saqlandi.</p>':"")+form(csrf,"save_access",controls)+next+' <a href="/choose-chats">Birinchi sahifa</a>');

}
export async function grantChat(store:Store,read:typeof telegramRead,id:string|null) {
  if(!validChat(id))throw new Fault("Chat ID yaroqsiz");
  const rev=await store.revision(),fp=await store.digest;
  if((await store.status()).session!=="enabled")throw new Fault("Telegram’ni ulang",409);
  const refs=await read(store.env,"resolve",{},new Set([id!]));
  if(!Object.hasOwn(refs,id!))throw new Fault("Chat topilmadi",404);
  const key="refs:"+fp;
  const gate="coalesce((SELECT value FROM state WHERE key='revision'),'')=?";
  const result=await store.db.batch([
    store.stmt("INSERT INTO state(key,value) SELECT ?,? WHERE "+gate+" ON CONFLICT(key) DO UPDATE SET value=json_patch(value,excluded.value) RETURNING key",key,JSON.stringify(refs),rev),
    store.stmt("INSERT OR IGNORE INTO grants(id) SELECT ? WHERE "+gate,id,rev),
    store.stmt("INSERT INTO state(key,value) SELECT 'revision',? WHERE "+gate+" ON CONFLICT(key) DO UPDATE SET value=excluded.value",crypto.randomUUID(),rev)
  ]);
  if(!result[0]?.results?.length)throw new Fault("Chat sozlamalari o‘zgardi. Qayta urinib ko‘ring",409);
}
