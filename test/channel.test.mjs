import test from "node:test";
import assert from "node:assert/strict";
import {setup} from "./fixture.mjs";
globalThis.self??=globalThis;

async function editor(t){
  const owner=51,bot=67,channel=-100123456;
  const s={publish:[],messages:[],updates:[],model:[],methodNames:[],name:"example_channel",stock:[]};
  const h=setup(undefined,undefined,async(_,run)=>run(async req=>{
    s.methodNames.push(req.className);
    if(req.className==="users.GetUsers")return [{self:true,id:owner}];
    if(["messages.GetPinnedDialogs","messages.GetDialogs"].includes(req.className))return {dialogs:[],messages:[]};
    throw Error("No personal reads or sends expected");
  }));
  Object.assign(h.env,{RELAY_BOT_TOKEN:bot+":fixture",RELAY_CHANNEL_ID:String(channel),RELAY_CHANNEL_BRIEF:"Test gardening tips",
    PEXELS_API_KEY:"mock",OPENAI_API_KEY:"mock",RELAY_AI_MODEL:"mock",RELAY_VAULT_KEY:"a".repeat(64)});
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  const chat={type:"private",id:owner};
  globalThis.fetch=async(url,opts)=>{
    const upload=opts.body instanceof FormData;
    const b=upload?Object.fromEntries(opts.body):opts.body?JSON.parse(opts.body):{};
    if(url==="https://api.openai.com/v1/responses"){
      s.model.push(b);
      if(b.background)return Response.json({id:"resp_fixture",status:"queued"});
      const ideas=Array.from({length:JSON.parse(b.input).count},(_,i)=>({angle:"Tip "+i,body:"Gardening tip "+i,query:"gardening",visual:"Original editorial garden"}));
      return Response.json({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify({ideas})}]}]});
    }
    if(url==="https://api.openai.com/v1/responses/resp_fixture"){
      if(s.wait)return Response.json({id:"resp_fixture",status:"in_progress"});
      const output=s.model.at(-1).tools[0].type==="web_search"?
        [{type:"message",content:[{type:"output_text",text:"Source-backed post",annotations:s.noSource?[]:[{type:"url_citation",url:"https://example.org/garden"}]}]}]:
        [{type:"image_generation_call",result:"iVBORw0KGgo="}];
      return Response.json({id:"resp_fixture",status:"completed",output});
    }
    if(url.startsWith("https://api.pexels.com/v1/")){
      s.stock.push(url);
      const source="https://www.pexels.com/photo/garden/";
      return Response.json({photos:[{src:{large:s.badHost?"https://example.org/bad":"https://images.pexels.com/photos/1.png"},url:source,photographer:"Test"}],
        videos:[{url:source,user:{name:"Test"},video_files:[{file_type:"video/mp4",width:720,height:1280,link:"https://videos.pexels.com/v.mp4"}]}]});
    }
    assert.ok(url.startsWith("https://api.telegram.org/bot"+bot+":fixture/"));
    const op=url.split("/").at(-1);
    let result=true;
    if(op==="getUpdates")result=s.updates.filter(u=>u.update_id>=b.offset).slice(0,5);
    else if(op==="getChat")result={id:channel,type:"channel",username:s.name};
    else if(op==="getChatMember")result={user:{id:b.user_id},status:"administrator",can_post_messages:b.user_id!==s.denied};
    else if(op.startsWith("send")){
      if(Number(b.chat_id)===channel){
        s.publish.push({op,...b});
        if(s.uncertain)throw Error("No confirmation");
        result={message_id:123,chat:{type:"channel",id:channel}};
      }else{
        assert.equal(Number(b.chat_id),owner);
        result={chat,from:{id:bot},message_id:s.messages.length+1,text:b.text,caption:b.caption,
          reply_markup:upload?JSON.parse(b.reply_markup):b.reply_markup};
        for(const kind of ["photo","video","document"])if(b[kind]){
          const file=upload?"generated":b[kind].startsWith("https:")?"stock-"+kind:b[kind];
          const asset={file_id:file,file_unique_id:"uid-"+file};
          result[kind]=kind==="photo"?[asset]:asset;
        }
        s.messages.push(result);
      }
    }else assert.equal(op,"answerCallbackQuery");
    return Response.json({ok:true,result});
  };
  await h.activate();
  const fields=async()=>{
    const page=await (await h.send("/choose-chats")).text();
    return {revision:page.match(/name="revision" value="([^"]*)"/)[1],session:page.match(/name="session" value="([^"]+)"/)[1]};
  };
  await h.admin("save_access",{mode:"all",...await fields()});
  await h.admin("inbox_on",{confirm:"approve_only",...await fields()});
  const queue=data=>s.updates.push({update_id:s.updates.length+1,...data});
  s.tell=(text,more={})=>queue({message:{from:{id:owner},chat,date:Math.floor(Date.now()/1000),text,...more}});
  s.last=()=>s.messages.at(-1);
  s.tap=(action,m=s.last(),user=owner)=>{
    const data=m.reply_markup.inline_keyboard.flat().find(x=>x.callback_data.startsWith("pub."+action+".")).callback_data;
    assert.ok(data.length<=64);
    queue({callback_query:{message:m,from:{id:user},id:"test",data}});
  };
  s.tick=async()=>{
    const r=await h.call("telegram_inbox_tick");
    assert.ok(!r.isError);
    assert.ok(!s.methodNames.includes("messages.SendMessage"));
  };
  return Object.assign(s,h);
}

test("scheduled private ideas once per local day, separate preview and explicit single approval",async t=>{
  const s=await editor(t);
  s.env.RELAY_CHANNEL_HOUR="0";
  await s.tick();await s.tick();
  assert.equal(s.model.length,1);
  assert.equal(s.messages.length,1);
  const list=s.last();
  assert.match(list.text,/Tip 2/);
  s.tap("pick1");await s.tick();
  const preview=s.last();
  assert.equal(preview.text,"Gardening tip 1");
  s.tap("pick1",list);await s.tick();
  assert.equal(s.last(),preview);
  assert.equal(s.publish.length,0);
  s.tap("publish",preview);s.tap("publish",preview);
  await s.tick();await s.tick();
  assert.equal(s.publish.length,1);
  assert.equal(s.publish[0].text,preview.text);
  assert.equal(s.publish[0].reply_markup,undefined);
  assert.equal(s.publish[0].chat_id,s.env.RELAY_CHANNEL_ID);
  const db=JSON.stringify(s.sql.prepare("select * from state union select op,outcome from audit").all());
  assert.ok(!db.includes("Gardening tip") && !db.includes("Tip 1"));
});

test("media search and owner edit invalidate earlier versions; only reviewed Telegram file ID reaches the channel",async t=>{
  const s=await editor(t);
  s.tell("/post Spring garden");await s.tick();
  const first=s.last();
  s.tap("photo");await s.tick();
  const photo=s.last();
  assert.equal(photo.photo[0].file_id,"stock-photo");
  s.tap("publish",first);await s.tick();
  s.tap("video",photo);await s.tick();
  const video=s.last();
  assert.equal(video.video.file_id,"stock-video");
  s.tap("publish",photo);await s.tick();
  s.tap("edit",video);await s.tick();
  const prompt=s.last();
  s.tap("publish",video);await s.tick();
  s.tell("Edited post",{reply_to_message:prompt});await s.tick();
  const edited=s.last();
  assert.equal(edited.caption,"Edited post");
  assert.equal(s.publish.length,0);
  s.tap("publish",edited);await s.tick();
  assert.equal(s.publish[0].op,"sendVideo");
  assert.equal(s.publish[0].video,"stock-video");
  assert.equal(s.publish[0].caption,"Edited post");
});

test("generated image is polled then uploaded to the owner before any channel post",async t=>{
  const s=await editor(t);
  s.tell("/post");await s.tick();
  const first=s.last();
  s.tap("art");await s.tick();
  assert.equal(s.model.at(-1).tools[0].type,"image_generation");
  s.tap("publish",first);await s.tick();
  s.wait=true;await s.tick();s.wait=false;await s.tick();
  assert.equal(s.last().photo[0].file_id,"generated");
  assert.equal(s.publish.length,0);
  s.tap("publish");await s.tick();
  assert.equal(s.publish[0].photo,"generated");
});

test("research uses actual returned citations and requires fresh approval",async t=>{
  const s=await editor(t);
  s.tell("/ideas");await s.tick();s.tap("pick0");await s.tick();
  const old=s.last();
  s.tap("web");await s.tick();await s.tick();
  const researched=s.last();
  assert.match(researched.text,/https:\/\/example.org\/garden/);
  s.tap("publish",old);await s.tick();
  assert.equal(s.publish.length,0);
  s.tap("publish",researched);await s.tick();
  assert.equal(s.publish[0].text,researched.text);
});

test("owner can attach a document and see its final caption",async t=>{
  const s=await editor(t);
  s.tell("/post");await s.tick();s.tap("edit");await s.tick();
  s.tell(undefined,{reply_to_message:s.last(),caption:"Final",document:{file_id:"file1",file_unique_id:"uid-file1"}});
  await s.tick();assert.equal(s.last().caption,"Final");
  s.tap("publish");await s.tick();
  assert.equal(s.publish[0].document,"file1");
});

for(const reason of ["wrong owner","tampered preview","changed channel","owner lost access","bot lost access","cancelled","expired","uncertain","bad host","missing source"]){
  test("channel safeguards: "+reason,async t=>{
    const s=await editor(t);
    s.tell("/post");await s.tick();const p=s.last();
    if(reason==="wrong owner")s.tap("publish",p,89);
    else if(reason==="tampered preview")s.tap("publish",{...p,text:"Other"});
    else if(reason==="bad host"){s.badHost=true;s.tap("photo");}
    else if(reason==="missing source"){s.noSource=true;s.tap("web");await s.tick();}
    else{
      if(reason==="changed channel")s.name="other";
      if(reason==="owner lost access")s.denied=51;
      if(reason==="bot lost access")s.denied=67;
      if(reason==="cancelled"){s.tap("cancel");await s.tick();}
      if(reason==="expired")s.sql.exec("update state set value=json_set(value,'$.expires',1) where key glob 'inbox:*:editor:*'");
      if(reason==="uncertain"){s.uncertain=true;s.tap("publish",p);await s.tick();}
      s.tap("publish",p);
    }
    await s.tick();
    assert.equal(s.publish.length,reason==="uncertain"?1:0);
    if(reason==="bad host" || reason==="missing source")assert.equal(s.messages.filter(m=>m.reply_markup?.inline_keyboard).length,1);
  });
}

test("automatic stock cover is optional and never initiates paid image generation or publication",async t=>{
  const s=await editor(t);s.env.RELAY_AUTO_PHOTO="1";
  s.tell("/post");await s.tick();
  assert.equal(s.last().photo[0].file_id,"stock-photo");
  assert.equal(s.model.length,1);
  const preview=s.last();
  s.tap("plain");await s.tick();
  const plain=s.last();
  s.tap("publish",preview);await s.tick();
  assert.equal(s.publish.length,0);
  s.tap("publish",plain);await s.tick();
  assert.equal(s.publish[0].op,"sendMessage");
});

test("an altered media ID, untrusted sender and a forwarded command cannot publish",async t=>{
  const s=await editor(t);s.env.RELAY_AUTO_PHOTO="1";
  s.tell("/post",{forward_origin:{type:"user"}});await s.tick();
  s.tell("/ideas",{from:{id:999}});await s.tick();
  assert.equal(s.model.length,0);
  s.tell("/post");await s.tick();
  s.tap("publish",{...s.last(),photo:[{file_id:"other",file_unique_id:"other"}]});await s.tick();
  assert.equal(s.publish.length,0);
});

test("channel disabled by default and pending previews stop working after destination switch",async t=>{
  const s=await editor(t);
  const previous=s.env.RELAY_CHANNEL_ID;
  delete s.env.RELAY_CHANNEL_ID;
  s.tell("/ideas");await s.tick();
  assert.equal(s.model.length,0);
  s.env.RELAY_CHANNEL_ID=previous;s.tell("/post");await s.tick();
  s.env.RELAY_CHANNEL_ID="-100222333";
  s.tap("publish");await s.tick();
  assert.equal(s.publish.length,0);
});
