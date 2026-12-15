import assert from "node:assert/strict";
import test from "node:test";
import {setup} from "./fixture.mjs";
globalThis.self??=globalThis;

async function harness(t,{ai=true,enable=true,archive=false}={}){
  const now=Math.floor(Date.now()/1000)+1,owner=51,bot=67;
  const f={sent:[],updates:[],previews:[],ai:[],calls:[],history:[],notices:[]};
  const group={chatId:7},title="Team";
  const source={className:"Message",peerId:group,id:12,date:now,message:"When is the delivery?",fromId:{userId:71}};
  f.history.push(source);
  f.source=source;
  const dialog={dialogs:[{peer:group,topMessage:12}],chats:[{id:7,className:"Chat",title}],messages:[source]};
  f.dialog=dialog;
  const empty={dialogs:[],chats:[],messages:[]};
  async function invoke(req){
    f.calls.push(req.className);
    // Check actual serialization, including long IDs and the reply header.
    req.getBytes();
    switch(req.className){
      case "users.GetUsers":return [{id:owner,self:true,firstName:"Alex"}];
      case "messages.GetPinnedDialogs":return empty;
      case "messages.GetDialogs":return req.folderId===Number(archive)?dialog:empty;
      case "messages.GetHistory":return {messages:f.history.filter(m=>!req.offsetId || m.id<req.offsetId).slice(0,req.limit)};
      case "channels.GetMessages":
      case "messages.GetMessages":return {messages:f.deleted?[]:[source]};
      case "messages.GetPeerDialogs":return dialog;
      case "messages.SendMessage":
        f.sent.push(req);
        if(f.timeout)throw Error("Ambiguous delivery");
        return {};
      default:throw Error("Unexpected call");
    }
  }
  const h=setup(undefined,undefined,async(_,run)=>run(invoke));
  Object.assign(h.env,{RELAY_BOT_TOKEN:bot+":fixture",RELAY_WORK_TERMS:"delivery",RELAY_VAULT_KEY:"f".repeat(64),
    OPENAI_API_KEY:"synthetic",RELAY_AI_MODEL:"fixture",
    RELAY_AI_SCOPES:JSON.stringify({[ai?"group:7":"group:8"]:{consent:true,from:now-5,until:now+600,context:"Delivery at 16:00"}})});
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  const chat={type:"private",id:owner};
  globalThis.fetch=async(url,opts)=>{
    const body=JSON.parse(opts.body);
    if(url==="https://api.openai.com/v1/responses"){
      f.ai.push(body);
      if(f.failAI)return new Response(null,{status:500});
      const alerts=[{id:12,reason:"Yetkazish vaqtini so‘rayapti.",draft:"At 16:00.",evidence:f.unsupported?"no such fact":"Delivery at 16:00"},
        {id:99,reason:"Injected",draft:"Fake",evidence:"Delivery at 16:00"}];
      return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify({alerts})}]}]});
    }
    assert.ok(url.startsWith("https://api.telegram.org/bot"+bot+":fixture/"));
    let result=true;
    if(url.endsWith("/getUpdates"))result=f.updates.filter(u=>u.update_id>=body.offset).slice(0,body.limit);
    else if(url.endsWith("/sendMessage")){
      assert.equal(String(body.chat_id),String(owner));
      result={message_id:f.notices.length+1,chat,from:{id:bot},text:body.text,reply_markup:body.reply_markup};
      f.notices.push(result);
      if(result.reply_markup?.inline_keyboard)f.previews.push(result);
    }else assert.ok(url.endsWith("/answerCallbackQuery"));
    return Response.json({ok:true,result});
  };
  await h.activate();
  const fields=async()=>{
    const html=await (await h.send("/choose-chats")).text();
    return {revision:html.match(/name="revision" value="([^"]*)"/)[1],session:html.match(/name="session" value="([^"]+)"/)[1]};
  };
  f.mode=async mode=>h.admin("save_access",{mode,...await fields()});
  f.enable=async()=>h.admin("inbox_on",{confirm:"approve_only",...await fields()});
  if(enable){
    assert.equal((await f.mode("all")).status,303);
    assert.equal((await f.enable()).status,303);
  }
  f.tick=async(args={})=>h.call("telegram_inbox_tick",args);
  f.run=async()=>{
    const result=await f.tick();
    assert.ok(!result.isError,result.content[0].text+" "+f.calls.join(","));
    return JSON.parse(result.content[0].text);
  };
  f.tap=(action,message=f.previews.at(-1),user=owner)=>{
    const data=message.reply_markup.inline_keyboard.flat().find(b=>b.callback_data.startsWith(action+".")).callback_data;
    assert.ok(data.length<=64);
    f.updates.push({update_id:f.updates.length+1,callback_query:{id:"mock",from:{id:user},message,data}});
  };
  f.edit=(text,prompt)=>f.updates.push({update_id:f.updates.length+1,message:{chat,from:{id:owner},reply_to_message:prompt,text}});
  return Object.assign(f,{...h,calls:f.calls});
}

test("inbox is a separate opt-in, with no MCP send/approval parameters",async t=>{
  const f=await harness(t,{enable:false});
  assert.equal((await f.enable()).status,409);
  await f.mode("all");
  assert.ok((await f.tick()).isError);
  assert.equal((await f.enable()).status,303);
  assert.ok((await f.tick({chat_id:"group:7",text:"send",approve:true})).isError);
  assert.equal(f.calls.length,0);
});

test("archived untagged request, exact preview, no plaintext storage, one reply on repeated approval",async t=>{
  const f=await harness(t,{archive:true});
  assert.equal((await f.run()).alerts,1);
  const card=f.previews[0];
  assert.ok(card.text.includes("Team (group:7)") && card.text.includes(f.source.message) && card.text.endsWith("At 16:00."));
  assert.equal(f.ai[0].store,false);
  const db=JSON.stringify(f.sql.prepare("SELECT * FROM state UNION SELECT op,outcome FROM audit").all());
  for(const text of [f.source.message,"At 16:00.","Delivery at 16:00",f.env.RELAY_BOT_TOKEN])assert.ok(!db.includes(text));
  await f.run();await f.run();
  assert.equal(f.previews.length,1);
  assert.equal(f.sent.length,0);
  f.tap("send");f.tap("send");
  const results=await Promise.all([f.tick(),f.tick()]);
  assert.ok(results.some(r=>!r.isError));
  assert.equal(f.sent.length,1);
  assert.equal(f.sent[0].message,"At 16:00.");
  assert.equal(f.sent[0].replyTo.replyToMsgId,12);
  assert.equal(String(f.sent[0].peer.chatId),"7");
  assert.notEqual(String(f.sent[0].randomId),"0");
});

test("editing locks the previous version, requires correct reply and fresh approval",async t=>{
  const f=await harness(t);
  await f.run();
  const old=f.previews[0];
  f.tap("edit");f.tap("send",old);await f.run();
  const prompt=f.notices.at(-1);
  assert.ok(prompt.reply_markup.force_reply);
  f.edit("Wrong prompt",{...prompt,message_id:900});
  f.edit("Updated <time> & details",prompt);
  await f.run();
  assert.equal(f.previews.length,2);
  assert.ok(f.previews[1].text.endsWith("Updated <time> & details"));
  f.tap("send",old);await f.run();
  assert.equal(f.sent.length,0);
  f.tap("send");await f.run();
  assert.deepEqual(f.sent.map(r=>r.message),["Updated <time> & details"]);
});

test("forged user, group callback, altered card, other message ID and skipped card cannot send",async t=>{
  const f=await harness(t);await f.run();
  const card=f.previews[0];
  f.tap("send",card,123);
  f.tap("send",{...card,chat:{id:51,type:"group"}});
  f.tap("send",{...card,text:"New draft"});
  f.tap("send",{...card,message_id:222});
  f.tap("skip");await f.run();
  f.tap("send");await f.run();
  assert.equal(f.sent.length,0);
  assert.ok(f.notices.at(-1).text.includes("O‘tkazib"));
});

for(const scenario of ["deleted","changed","answered","revoked","narrowed","off","expired"]){
  test("fail closed when "+scenario,async t=>{
    const f=await harness(t);await f.run();f.tap("send");
    if(scenario==="deleted")f.deleted=true;
    if(scenario==="changed")f.source.message="Different";
    if(scenario==="answered")f.history.unshift({...f.source,id:13,out:true,replyTo:{replyToMsgId:12}});
    if(scenario==="revoked")await f.admin("revoke",{confirm:"revoke"});
    if(scenario==="narrowed")await f.mode("selected");
    if(scenario==="off")await f.admin("inbox_off");
    if(scenario==="expired")f.sql.exec("UPDATE state SET value=json_set(value,'$.expires',1) WHERE key GLOB 'inbox:*:card:*'");
    const r=await f.tick();
    assert.equal(!!r.isError,["revoked","narrowed","off"].includes(scenario));
    assert.equal(f.sent.length,0);
  });
}
test("unknown delivery remains consumed",async t=>{
  const f=await harness(t);await f.run();f.timeout=true;
  f.tap("send");await f.run();f.tap("send");await f.run();
  assert.equal(f.sent.length,1);
  assert.ok(f.notices.at(-1).text.includes("tasdiqlanmadi"));
});
test("no consent in this chat: local untagged work change, owner-written draft only",async t=>{
  const f=await harness(t,{ai:false});
  f.source.message="Delivery postponed until Friday";
  await f.run();
  assert.equal(f.ai.length,0);
  assert.ok(f.previews[0].text.includes("o‘zgarish"));
  assert.equal(f.previews[0].reply_markup.inline_keyboard.length,1);
  f.tap("edit");await f.run();f.edit("Thank you",f.notices.at(-1));await f.run();
  assert.equal(f.sent.length,0);
  f.tap("send");await f.run();
  assert.equal(f.sent[0].message,"Thank you");
});
test("AI outage or unsupported evidence does not enable send",async t=>{
  const f=await harness(t);f.unsupported=true;await f.run();
  assert.equal(f.previews[0].reply_markup.inline_keyboard.length,1);
  f.source.id=13;f.dialog.dialogs[0].topMessage=13;f.failAI=true;
  await f.run(); // Finish the archive before revisiting normal dialogs.
  const next=await f.run();
  assert.equal(next.fallback,true);
  assert.equal(f.previews.length,2);
  assert.equal(f.previews[1].reply_markup.inline_keyboard.length,1);
  assert.equal(f.sent.length,0);
});

test("same-chat AI can flag an indirect question without a keyword or tag",async t=>{
  const f=await harness(t);
  f.source.message="What time should we expect the van?";
  f.history.push({...f.source,id:11,message:"outside grant",date:f.source.date-100},
    {...f.source,id:10,message:"protected",noforwards:true},
    {...f.source,id:9,message:"other group",peerId:{chatId:8}});
  await f.run();
  const input=JSON.parse(f.ai[0].input);
  assert.deepEqual(input.context.map(m=>m.id),[12]);
  assert.equal(f.previews.length,1);
  assert.ok(f.previews[0].text.includes("Yetkazish vaqtini"));
});

test("history checkpoints cover busy dialogs, ignore outgoing/old/foreign data and notice later activity",async t=>{
  const f=await harness(t,{ai:false});
  f.dialog.dialogs[0].topMessage=45;
  f.history=Array.from({length:45},(_,i)=>({...f.source,id:45-i,message:"chatter"}));
  f.history[1].message="Delivery changed";
  f.history[40].message="Delivery delayed";
  Object.assign(f.history[2],{out:true,message:"Delivery?"});
  Object.assign(f.history[3],{peerId:{chatId:8},message:"Delivery?"});
  Object.assign(f.history[4],{date:f.source.date-3600,message:"Delivery?"});
  await f.run();await f.run();await f.run();
  assert.equal(f.previews.length,2);
  f.dialog.dialogs[0].topMessage=46;
  f.history.unshift({...f.source,id:46,message:"Delivery cancelled"});
  await f.run();await f.run();
  assert.equal(f.previews.length,3);
  assert.ok(f.previews.at(-1).text.includes("Delivery cancelled"));
  assert.equal(f.ai.length,0);
});

test("private direct question without work terms or AI consent",async t=>{
  const f=await harness(t,{ai:false});
  f.dialog.dialogs[0].peer={userId:71};
  f.dialog.users=[{id:71,firstName:"Customer",accessHash:1}];
  f.source.peerId={userId:71};
  f.source.message="Qachon kelasiz?";
  await f.run();
  assert.ok(f.previews[0].text.includes("Customer (user:71)"));
  assert.equal(f.ai.length,0);
});

test("no bot-to-bot feedback and no service login notifications",async t=>{
  const f=await harness(t);
  for(const id of [67,777000,51]){
    f.dialog.dialogs[0].peer={userId:id};
    f.dialog.users=[{id,firstName:"Account",accessHash:1}];
    f.source.peerId={userId:id};
    await f.run();
  }
  assert.equal(f.previews.length,0);
  assert.equal(f.calls.includes("messages.GetHistory"),false);
});

test("supergroup replies bind the channel ID, original message and personal send-as peer",async t=>{
  const f=await harness(t,{ai:false});
  f.dialog.dialogs[0].peer={channelId:17};
  f.dialog.chats=[{id:17,className:"Channel",title:"Delivery",accessHash:43}];
  f.source.peerId={channelId:17};
  await f.run();f.tap("edit");await f.run();
  f.edit("Accepted",f.notices.at(-1));await f.run();
  f.tap("send");await f.run();
  assert.ok(f.calls.includes("channels.GetMessages"));
  assert.equal(f.sent.length,1);
  assert.equal(String(f.sent[0].peer.channelId),"17");
  assert.equal(f.sent[0].sendAs.className,"InputPeerSelf");
  assert.equal(f.sent[0].replyTo.replyToMsgId,12);
});
