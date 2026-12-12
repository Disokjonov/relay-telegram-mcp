import test from "node:test";
import assert from "node:assert/strict";
import {createCipheriv,randomBytes} from "node:crypto";
import {probe,limited} from "../outputs/testing.mjs";
globalThis.self??=globalThis;
// Emulate Telegram's obfuscated abridged frames at the Worker WebSocket boundary.
function endpoint(wrongNonce=false){
  let decode,encode,closed=0;
  const ws=new EventTarget();
  Object.assign(ws,{accept(){},close(){closed++;},send(packet){
    const bytes=Buffer.from(packet);
    if(!decode){
      const reversed=Buffer.from(bytes.subarray(8,56)).reverse();
      decode=createCipheriv("aes-256-ctr",bytes.subarray(8,40),bytes.subarray(40,56));
      encode=createCipheriv("aes-256-ctr",reversed.subarray(0,32),reversed.subarray(32));
      assert.deepEqual(decode.update(bytes).subarray(56,60),Buffer.alloc(4,0xef));
      return;
    }
    const frame=decode.update(bytes);
    assert.equal(frame.readUInt32LE(21),0xbe7e8ef1);
    const nonce=Buffer.from(frame.subarray(25,41));if(wrongNonce)nonce[0]^=1;
    const res=Buffer.concat([Buffer.from("63241605","hex"),nonce,randomBytes(16),Buffer.from([1,3,0,0]),Buffer.from("15c4b51c00000000","hex")]);
    const header=Buffer.alloc(20);header.writeBigUInt64LE(1n,8);header.writeUInt32LE(res.length,16);
    const reply=encode.update(Buffer.concat([Buffer.from([(20+res.length)/4]),header,res]));
    for(const part of [reply.subarray(0,3),reply.subarray(3)]) {
      const event=new Event("message");event.data=Uint8Array.from(part).buffer;ws.dispatchEvent(event);
    }
  }});
  return {ws,closed:()=>closed};
}
test("GramJS verifies real serialized MTProto frames and rejects a mismatched nonce",async()=>{
  const old=globalThis.fetch;
  try{
    for(const bad of [false,true]){
      const dest=endpoint(bad);
      globalThis.fetch=async()=>({status:101,headers:new Headers({"Sec-WebSocket-Protocol":"binary"}),webSocket:dest.ws});
      if(bad)await assert.rejects(probe(2),/nonce|verification/i);else assert.equal(await probe(2),true);
      assert.ok(dest.closed()>0);
    }
  }finally{globalThis.fetch=old;}
});
test("timeout aborts the underlying operation",async()=>{
  let aborted=false;
  await assert.rejects(limited(s=>new Promise(()=>s.addEventListener("abort",()=>aborted=true)),8),/timed out/);
  assert.equal(aborted,true);
});
test("production reader issues only scoped Telegram RPCs and drops foreign results",async()=>{
  const {dispatchRead}=await import("../outputs/testing.mjs");
  const allowed=new Set(["group:7"]),refs={"group:7":"0"},sent=[];
  async function telegram(request){
    sent.push(request.className);
    if(request.className==="messages.GetPeerDialogs"){
      assert.equal(request.peers.length,1);assert.equal(String(request.peers[0].peer.chatId),"7");
      return {dialogs:[{peer:{chatId:7}},{peer:{chatId:8}}],chats:[{id:7,className:"Chat",title:"Allowed"},{id:8,className:"Chat",title:"Other"}]};
    }
    assert.equal(String(request.peer.chatId),"7");
    return {messages:[7,8].map(id=>({className:"Message",peerId:{chatId:id},id,date:1,message:"text"+id}))};
  }
  const list=await dispatchRead(telegram,"telegram_list_dialogs",{},allowed,refs);
  assert.equal(list.length,1);assert.equal(list[0].chat_id,"group:7");
  assert.equal((await dispatchRead(telegram,"telegram_get_chat_info",{chat_id:"group:7"},allowed,refs)).title,"Allowed");
  for(const n of ["telegram_get_history","telegram_search_messages"]){
    const r=await dispatchRead(telegram,n,{chat_id:"group:7",query:"q"},allowed,refs);assert.deepEqual(r,[{id:7,date:1,text:"text7"}]);
  }
  assert.deepEqual(sent,["messages.GetPeerDialogs","messages.GetPeerDialogs","messages.GetHistory","messages.Search"]);
});
test("dialog enumeration visits pinned, ordinary, later, and archived pages",async()=>{
  const {dispatchRead}=await import("../outputs/testing.mjs");
  const visited=[];
  async function invoke(q){
    visited.push([q.className,q.folderId]);
    const pinned=q.className==="messages.GetPinnedDialogs";
    const ids=q.folderId?(pinned?[]:[44]):pinned?[1,2]:q.offsetId?[]:[3];
    return {dialogs:ids.map(id=>({peer:{chatId:id},topMessage:id})),chats:ids.map(id=>({id,className:"Chat",title:"Chat "+id})),messages:ids.map(id=>({id,peerId:{chatId:id},date:20+id}))};
  }
  let cursor="";const ids=[];
  for(let i=0;i<10;i++){
    const page=await dispatchRead(invoke,"dialog_page",{cursor,anchor:"0",limit:1},new Set(),{});
    ids.push(...page.rows.map(r=>r.chat_id));
    if(!page.next_cursor)break;
    cursor=page.next_cursor;
  }
  assert.deepEqual([...new Set(ids)],["group:1","group:2","group:3","group:44"]);
  assert.ok(visited.some(([type,folder])=>type==="messages.GetDialogs" && folder===1));
});
