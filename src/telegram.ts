import bigInt from "big-integer";
import {Buffer} from "buffer";
import {Api} from "telegram/tl";
import {LAYER} from "telegram/tl/AllTLObjects";
import {computeCheck} from "telegram/Password";
import {StringSession} from "telegram/sessions/StringSession";
import {ConnectionTCPObfuscated} from "telegram/network/connection/TCPObfuscated";
import {MTProtoSender} from "telegram/network/MTProtoSender";
import {MTProtoPlainSender} from "telegram/network/MTProtoPlainSender";
import {Logger,LogLevel} from "telegram/extensions/Logger";
import {hosts} from "./transport.ts";
import {socketClass} from "./socket.ts";
export type Secrets = {TG_API_ID?:string,TG_API_HASH?:string,TG_SESSION?:string};
const logger = new Logger(LogLevel.NONE);
const zero = bigInt.zero;
const budget = 10000;
function connection(dc:number,signal:AbortSignal) {
  if(!hosts[dc-1]) throw new Error("Unsupported data center");
  return new ConnectionTCPObfuscated({ip:hosts[dc-1],port:443,dcId:dc,loggers:logger,socket:socketClass(signal) as any,testServers:false});
}
export async function limited<T>(work:(signal:AbortSignal)=>Promise<T>,ms=budget):Promise<T> {
  const control=new AbortController();
  let timer:ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([work(control.signal),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>{control.abort();reject(new Error("Request timed out"));},ms);
    })]);
  } finally {clearTimeout(timer!);control.abort();}
}
export async function probe(dc:number) {
  return limited(async signal=>{
    const link=connection(dc,signal);
    try {
      await link.connect();
      const nonce=bigInt(Buffer.from(crypto.getRandomValues(new Uint8Array(15))).toString("hex"),16);
      const res:any=await new MTProtoPlainSender(link,logger).send(new Api.ReqPqMulti({nonce}));
      if(res.className!=="ResPQ" || !res.nonce.equals(nonce)) throw new Error("MTProto verification failed");
      return true;
    } finally {await link.disconnect();}
  });
}
export function sessionDc(env:Secrets) {
  if(!env.TG_SESSION || !/^\d{1,10}$/.test(env.TG_API_ID||"") || !/^[a-f\d]{32}$/i.test(env.TG_API_HASH||"")) return 0;
  try {return new StringSession(env.TG_SESSION).dcId;} catch {return 0;}
}
export function validApi(id:string, hash:string) {
  return /^[1-9]\d{0,9}$/.test(id) && Number(id)<=2147483647 && /^[a-f\d]{32}$/i.test(hash);
}
async function connectSession(env:Secrets,dc:number,saved:string|undefined,updates:boolean,signal:AbortSignal,run:(invoke:(req:any)=>Promise<any>,save:()=>string)=>Promise<any>) {
  const session=new StringSession(saved);
  await session.load();
  if(saved && (session.dcId!==dc || session.authKey?.getKey()?.length!==256)) throw new Error("Invalid session");
  session.setDC(dc,hosts[dc-1],443);
  const link=connection(dc,signal);
  const sender=new MTProtoSender(session.authKey,{...MTProtoSender.DEFAULT_OPTIONS,logger,retries:1,reconnectRetries:0,delay:0,autoReconnect:false,dcId:dc,isMainSender:true,client:{},updateCallback:()=>{},securityChecks:true} as any);
  try {
    if(!await sender.connect(link,false)) throw new Error("Connection failed");
    session.setAuthKey(sender.authKey);
    let initialized=false;
    const invoke=async(req:any)=>{
      signal.throwIfAborted();
      const query=updates?req:new Api.InvokeWithoutUpdates({query:req});
      if(initialized) return sender.send(query);
      initialized=true;
      return sender.send(new Api.InvokeWithLayer({layer:LAYER,query:new Api.InitConnection({
        apiId:Number(env.TG_API_ID),deviceModel:"Relay",systemVersion:"Sites",appVersion:"1",systemLangCode:"en",langPack:"",langCode:"en",query
      })}));
    };
    return await run(invoke,()=>session.save());
  } finally {await sender.disconnect();}
}
export async function withSession(env:Secrets,run:(invoke:(req:any)=>Promise<any>)=>Promise<any>,timeout=budget) {
  if(!env.TG_SESSION) throw new Error("Session missing");
  return limited(signal=>connectSession(env,sessionDc(env),env.TG_SESSION,false,signal,run),timeout);
}
export type LoginState={dc:number; session?:string; importToken?:string; password?:boolean};
export async function qrLogin(env:Secrets,state:LoginState,password?:string) {
  return limited(async signal=>{
    let current=state;
    for(let steps=0;steps<3;steps++){
      const dc=current.dc;
      const result=await connectSession(env,dc,current.session,true,signal,async(invoke,save)=>{
        const success=async()=>{
          const self=await invoke(new Api.users.GetUsers({id:[new Api.InputUserSelf()]}));
          if(!self?.[0]?.self)throw new Error("Session unavailable");
          return {kind:"success",dc,session:save()};
        };
        try {
          if(password!==undefined) {
            const params=await invoke(new Api.account.GetPassword());
            const result=await invoke(new Api.auth.CheckPassword({password:await computeCheck(params,password)}));
            if(result.className!=="auth.Authorization") throw new Error("Unexpected authorization result");
            return await success();
          }
          const response=current.importToken
            ? await invoke(new Api.auth.ImportLoginToken({token:Buffer.from(current.importToken,"base64")}))
            : await invoke(new Api.auth.ExportLoginToken({apiId:Number(env.TG_API_ID),apiHash:env.TG_API_HASH!,exceptIds:[]}));
          if(response.className==="auth.LoginTokenMigrateTo") return {kind:"migrate",dc:response.dcId,importToken:response.token.toString("base64")};
          if(response.className==="auth.LoginTokenSuccess") return await success();
          if(response.className==="auth.LoginToken") return {kind:"qr",dc,session:save(),expires:response.expires,token:response.token.toString("base64").replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")};
          throw new Error("Unexpected login result");
        }catch(error){
          const code=(error as any)?.errorMessage;
          if(code==="SESSION_PASSWORD_NEEDED" || code==="PASSWORD_HASH_INVALID") return {kind:"password",dc,session:save(),invalid:code==="PASSWORD_HASH_INVALID"};
          throw error;
        }
      });
      if(result.kind!=="migrate") return result;
      current={dc:result.dc,importToken:result.importToken};
    }
    throw new Error("Too many data center migrations");
  },14000);
}
export function peerKey(peer:any) {
  if(peer.userId) return "user:"+peer.userId;
  if(peer.chatId) return "group:"+peer.chatId;
  if(peer.channelId) return "channel:"+peer.channelId;
  return "";
}
function dialogData(peer:any,raw:any) {
  const key=peerKey(peer);
  const entity=(peer.userId?raw.users:raw.chats).find((e:any)=>String(e.id)===key.split(":")[1] &&
    (peer.userId || (peer.channelId ? e.className.startsWith("Channel") : e.className.startsWith("Chat"))));
  if(!entity) return;
  const input=peer.userId?(entity.self?new Api.InputPeerSelf():new Api.InputPeerUser({userId:entity.id,accessHash:entity.accessHash})):peer.chatId?new Api.InputPeerChat({chatId:entity.id}):new Api.InputPeerChannel({channelId:entity.id,accessHash:entity.accessHash});
  return {input,info:{chat_id:key,title:String(entity.title || [entity.firstName,entity.lastName].filter(Boolean).join(" ") || key).slice(0,160),type:key.split(":")[0]}};
}
// Dialog discovery is restricted to explicit owner administration. Only peer references
// for approved IDs leave this operation. Message previews are never persisted.
async function resolveGrants(invoke:(req:any)=>Promise<any>,allowed:Set<string>) {
  if(!allowed.size) return {};
    let offsetPeer:any=new Api.InputPeerEmpty(),offsetId=0,offsetDate=0;
    const found=new Map();
    for(let page=0;page<10;page++){
      const raw=await invoke(new Api.messages.GetDialogs({offsetPeer,offsetId,offsetDate,limit:100,hash:zero,excludePinned:page>0}));
      let last:any;
      for(const item of raw.dialogs??[]){
        if(!item.peer) continue;
        const d=dialogData(item.peer,raw);
        if(!d) continue;
        last={...d,top:item.topMessage};
        if(allowed.has(d.info.chat_id)) found.set(d.info.chat_id,d);
      }
      if(found.size===allowed.size || raw.dialogs.length<100 || !last) break;
      const msg=raw.messages.find((m:any)=>m.id===last.top && m.peerId && peerKey(m.peerId)===last.info.chat_id);
      if(!msg || (offsetId===last.top && offsetDate===msg.date)) break;
      offsetId=last.top;offsetDate=msg.date;offsetPeer=last.input;
    }

  return Object.fromEntries([...found].map(([id,d])=>[id,peerReference(d.input)]));
}
function peerReference(input:Api.InputPeerSelf|Api.InputPeerUser|Api.InputPeerChat|Api.InputPeerChannel){
  if(input.className==="InputPeerSelf")return "self";
  return "accessHash" in input?String(input.accessHash??"0"):"0";
}
export function inputPeer(id:string,hash:string){
  const [type,n]=id.split(":");
  if (type==="user" && hash==="self") return new Api.InputPeerSelf();
  if (!/^-?\d+$/.test(hash)) throw new Error("Invalid peer reference");
  if (type==="user") return new Api.InputPeerUser({userId:bigInt(n),accessHash:bigInt(hash)});
  if (type==="channel") return new Api.InputPeerChannel({channelId:bigInt(n),accessHash:bigInt(hash)});
  return new Api.InputPeerChat({chatId:bigInt(n)});
}
export async function telegramRead(env:Secrets,name:string,args:any,allowed:Set<string>,refs:Record<string,string>={}) {
  return withSession(env,invoke=>dispatchRead(invoke,name,args,allowed,refs));
}
export async function dispatchRead(invoke:(req:any)=>Promise<any>,name:string,args:any,allowed:Set<string>,refs:Record<string,string>){
    if(name==="verify") {const r=await invoke(new Api.users.GetUsers({id:[new Api.InputUserSelf()]}));if(!r?.[0]?.self) throw new Error("Session unavailable");return true;}
    if(name==="logout") return invoke(new Api.auth.LogOut());
    if(name==="dialog_page"){
      const parts=(args.cursor||"").split(".");
      const folder=args.cursor==="archive" || parts[0].startsWith("1")?1:0;
      const pinned=!args.cursor || args.cursor==="archive" || /^[01]p/.test(args.cursor);
      const anchored=parts.length===4;
      const raw=pinned?await invoke(new Api.messages.GetPinnedDialogs({folderId:folder})):await invoke(new Api.messages.GetDialogs({folderId:folder,offsetPeer:anchored?inputPeer(parts[1],args.anchor):new Api.InputPeerEmpty(),offsetId:anchored?Number(parts[2]):0,offsetDate:anchored?Number(parts[3]):0,excludePinned:true,limit:args.limit,hash:zero}));
      const rows=[];let next="";
      for(const item of raw.dialogs??[]){
        if(!item.peer || item.className==="DialogFolder")continue;
        const d=dialogData(item.peer,raw);if(!d)continue;
        rows.push({...d.info,ref:peerReference(d.input)});
        const msg=raw.messages.find((m:any)=>m.id===item.topMessage && m.peerId && peerKey(m.peerId)===d.info.chat_id);
        if(args.inbox)Object.assign(rows.at(-1)!,{top:item.topMessage,date:msg?.date || 0});
        if(msg?.date)next=[folder,d.info.chat_id,item.topMessage,msg.date].join(".");
      }
      if(pinned){
        const offset=/^[01]p/.test(args.cursor)?Number(args.cursor.slice(2)):0;
        const end=offset+args.limit;
        if(rows.length>offset)return {rows:rows.slice(offset,end),next_cursor:end<rows.length?folder+"p"+end:folder+"start"};
        return dispatchRead(invoke,name,{...args,cursor:folder+"start"},allowed,refs);
      }
      const more=raw.dialogs?.length>=args.limit && next && next!==args.cursor;
      return {rows,next_cursor:more?next:folder===0?"archive":null};
    }
    if(name==="choices"){
      const raw=await invoke(new Api.messages.GetDialogs({offsetPeer:new Api.InputPeerEmpty(),offsetId:0,offsetDate:0,limit:100,hash:zero}));
      return (raw.dialogs??[]).flatMap((item:any)=>{
        const d=item.peer && dialogData(item.peer,raw);
        return d?[{...d.info,ref:peerReference(d.input)}]:[];
      });
    }
    if(name==="resolve") return resolveGrants(invoke,allowed);
    const selected=[...allowed].filter(id=>Object.hasOwn(refs,id)).slice(0,args.limit??20);
    if(name==="telegram_list_dialogs" || name==="telegram_get_chat_info"){
      if(!selected.length){if(name==="telegram_list_dialogs")return [];throw new Error("Chat reference unavailable");}
      const raw=await invoke(new Api.messages.GetPeerDialogs({peers:selected.map(id=>new Api.InputDialogPeer({peer:inputPeer(id,refs[id])}))}));
      const visible=(raw.dialogs??[]).filter((d:any)=>d.peer && allowed.has(peerKey(d.peer))).map((d:any)=>dialogData(d.peer,raw)?.info).filter(Boolean);
      if(name==="telegram_list_dialogs")return visible;
      const match=visible.find((v:any)=>v.chat_id===args.chat_id);
      if(!match) throw new Error("Chat unavailable");
      return match;
    }
    if(!allowed.has(args.chat_id) || !Object.hasOwn(refs,args.chat_id))throw new Error("Chat reference unavailable");
    if(name!=="telegram_get_history" && name!=="telegram_search_messages")throw new Error("Unknown read operation");
    const options={peer:inputPeer(args.chat_id,refs[args.chat_id]),offsetId:args.before_id??0,addOffset:0,limit:args.limit??20,maxId:0,minId:0,hash:zero};
    // Only the private question path supplies a date window. The public MCP
    // argument validator rejects these internal fields.
    const window=args.questionWindow;
    const req=name==="telegram_get_history"?new Api.messages.GetHistory({...options,offsetDate:window?.until??0}):new Api.messages.Search({...options,q:args.query,filter:new Api.InputMessagesFilterEmpty(),minDate:window?.from?window.from-1:0,maxDate:window?.until??0});
    const batch=await invoke(req);
    const messages=batch.messages.filter((m:any)=>m.className==="Message" && m.peerId && peerKey(m.peerId)===args.chat_id);
    if(window){
      return messages.filter((m:any)=>!m.noforwards && !m.ttlPeriod && m.date>=window.from &&
        (!window.until || m.date<window.until) && m.message?.trim()).map((m:any)=>{
          const user=batch.users?.find((u:any)=>String(u.id)===String((m.fromId||m.peerId).userId));
          const name=[user?.firstName,user?.lastName].filter(Boolean).join(" ");
          return {id:m.id,date:m.date,text:m.message.slice(0,4096),author:m.out?"Siz":name || "",replyTo:m.replyTo?.replyToMsgId || 0};
        });
    }
    return messages.map((m:any)=>({id:m.id,date:m.date,text:String(m.message??"").slice(0,4096)}));
}
export async function sessionFingerprint(env:Secrets){
    if(!env.TG_SESSION) return "";
    let bytes:Uint8Array;
    try {
      const session=new StringSession(env.TG_SESSION);await session.load();
      bytes=session.authKey?.getKey();
      if(bytes?.length!==256)return "";
    }catch{return "";}
    const b=await crypto.subtle.digest("SHA-256",new Uint8Array(bytes));
    return [...new Uint8Array(b)].map(n=>n.toString(16).padStart(2,"0")).join("");
  }
