import {Fault,validChat} from "./policy.ts";
import type {Store} from "./db.ts";
import type {telegramRead} from "./telegram.ts";

export const cursorPattern=/^(archive|[01]p[0-9]{1,6}|[01]start|[01]\.(?:user|group|channel):[1-9]\d{0,18}\.\d{1,10}\.\d{1,10})$/;
export async function catalogPage(store:Store,read:typeof telegramRead,cursor:string,limit:number){
  if(cursor && !cursorPattern.test(cursor))throw new Fault("Invalid dialog cursor");
  const fp=await store.digest;
  const parts=cursor.split(".");
  const anchor=parts.length===4?await store.get("peer:"+fp+":"+parts[1]):"";
  if(parts.length===4 && !anchor)throw new Fault("List chats again to refresh the cursor");
  const page=await read(store.env,"dialog_page",{cursor,anchor,limit},new Set());
  if(page.rows.length)await store.db.batch(page.rows.map((row:any)=>store.set("peer:"+fp+":"+row.chat_id,row.ref)));
  return {dialogs:page.rows.map(({ref,...info}:any)=>info),next_cursor:page.next_cursor};
}

// A Telegram page can contain only pinned dialogs, a folder marker, or no
// displayable chats. Fill the requested MCP page across those boundaries.
export async function catalogToolPage(store:Store,read:typeof telegramRead,cursor:string,limit:number){
  const dialogs:any[]=[];
  const visited=new Set<string>();
  let next:string|null=cursor;
  for(let hops=0;next!==null && dialogs.length<limit && hops<4;hops++){
    if(visited.has(next))throw new Fault("Dialog cursor did not advance",503);
    visited.add(next);
    const page=await catalogPage(store,read,next,limit-dialogs.length);
    dialogs.push(...page.dialogs);
    next=page.next_cursor;
  }
  if(next!==null && visited.has(next))throw new Fault("Dialog cursor did not advance",503);
  return {dialogs,next_cursor:next};
}

export async function saveAccess(store:Store,f:URLSearchParams){
  const mode=f.get("mode"),rev=f.get("revision"),fp=await store.digest;
  if(!fp || (await store.status()).session!=="enabled")throw new Fault("Telegram’ni ulang",409);
  if(mode!=="all" && mode!=="selected")throw new Fault("Ruxsat turini tanlang");
  if(rev===null || rev!==await store.revision() || f.get("session")!==fp)throw new Fault("Sahifani qayta oching",409);
  const shown=[...new Set(f.getAll("shown"))],chosen=new Set(f.getAll("chosen"));
  if(shown.length>30 || shown.some(x=>!validChat(x)) || [...chosen].some(x=>!shown.includes(x)))throw new Fault("Invalid chat selection");
  const gate="coalesce((SELECT value FROM state WHERE key='revision'),'')=? AND (SELECT value FROM state WHERE key='enabled')=?";
  const set=(k:string,v:string)=>store.stmt("INSERT INTO state(key,value) SELECT ?,? WHERE "+gate+" ON CONFLICT(key) DO UPDATE SET value=excluded.value RETURNING key",k,v,rev,fp);
  const changes=[set("all_session",mode==="all"?fp:"")];
  if(mode==="selected"){
    for(const id of shown){
      changes.push(chosen.has(id)
        ?store.stmt("INSERT OR IGNORE INTO grants(id) SELECT ? WHERE "+gate,id,rev,fp)
        :store.stmt("DELETE FROM grants WHERE id=? AND "+gate,id,rev,fp));
    }
  }
  changes.push(set("revision",crypto.randomUUID()));
  const result=await store.db.batch(changes);
  if(!result[0]?.results?.length)throw new Fault("Sozlamalar o‘zgardi. Sahifani yangilang.",409);
}
