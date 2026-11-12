/** Original {video,label,id,source,target}: a durable10400 publication, followed by14043 acknowledgement. */
import type {GameContext} from '../types.ts';
import {VIDEO_RULES,VideoGalleryError,videoGalleryCatalog} from './videoGalleryRules.ts';
import {videoMatchesFilter,videoRecord,videoHash,videoVisible} from './videoGalleryRecords.ts';
import {videoActor,videoCounters,writableVideoState,saveVideoState} from './videoGalleryState.ts';

export const hasVideoToken=(msg:string)=>msg.includes('{video');
const pattern=/^\{video,([^,{}]*),([1-9]\d*),([^,{}]+),([^,{}]+)\}$/;
const labels=['本周热门','擂台','群雄逐鹿','切磋','跨服逐鹿','跨服段位'];
const prefix=(zone:number)=>`video:chat:${zone}:`;
const key=(zone:number,rid:number,at:number)=>prefix(zone)+rid+':'+at;
const sealKey=(k:string)=>k.replace('video:chat:','video:chat-seal:');
function write(ctx:GameContext,k:string,value:Publication):void {const raw=JSON.stringify(value);ctx.world.deps.repo.setGlobal(k,raw);ctx.world.deps.repo.setGlobal(sealKey(k),videoHash(raw));}
// Explicit local retention for original links. Records themselves remain immutable and durable.
export const VIDEO_CHAT_SECONDS=7*86400;
const fail=(msg='录像分享链接或来源异常'):never=>{throw new VideoGalleryError(msg);};
type Publication={version:1;zone:number;rid:number;id:number;at:number;until:number;confirmed:boolean;message:Record<string,any>};
function decode(ctx:GameContext,raw:string):Publication {
  let value:Publication;try{value=JSON.parse(raw);}catch{fail();}
  const p=ctx.session.player!;
  if(!value||value.version!==1||value.zone!==p.row.zone_id||!Number.isSafeInteger(value.rid)||value.rid<1||!Number.isSafeInteger(value.id)||value.id<1||
    !Number.isSafeInteger(value.at)||value.at<0||value.at>0x7fffffff-VIDEO_CHAT_SECONDS||value.until!==value.at+VIDEO_CHAT_SECONDS||typeof value.confirmed!=='boolean'||
    !value.message||value.message.rid!==value.rid||value.message.zone_id!==value.zone||value.message.sendtime!==value.at||![1,4,8].includes(value.message.channel))fail();
  const token=value.message.msg?.match(pattern),source=videoRecord(ctx,value.id).publication;
  if(!token||Number(token[2])!==value.id||token[3]!==source.fighters[0].name_1||token[4]!==source.fighters[1].name_1)fail();
  if(ctx.world.deps.repo.getGlobal(sealKey(key(value.zone,value.rid,value.at)))!==videoHash(raw))fail();
  return value;
}
export function publishVideoChat(ctx:GameContext,message:Record<string,any>,beforeCommit?:()=>void):void {
  const p=ctx.session.player!,token=message.msg.match(pattern),id=Number(token?.[2]);
  if(p.lev<VIDEO_RULES.openLevel||!token||!Number.isSafeInteger(id)||id<1||![1,4,8].includes(message.channel)||
    typeof ctx.world.deps.config.platform!=='string'||!ctx.world.deps.config.platform||message.platform!==ctx.world.deps.config.platform||
    message.channel===1&&p.lev<20||message.channel===8&&p.lev<50||message.channel===4&&!p.row.guild_id)fail();
  p.repo.transaction(()=>{
    const actor=videoActor(ctx),{publication}=videoRecord(ctx,id),{stats}=videoCounters(ctx,id,actor),now=writableVideoState(ctx,actor,stats),label=token[1];
    if(!videoVisible(ctx,publication))fail();
    const kind=labels.indexOf(label)+1;
    if(label){const filter=videoGalleryCatalog(ctx.world.deps.data).find(f=>f.kind===kind&&f.condition.type==='all');if(!filter||!videoMatchesFilter(ctx,filter,publication,actor.stored))fail();}
    else if(!publication.fighters.some(f=>f.role_id_1===p.rid)&&!actor.stored.includes(id))fail();
    if(token[3]!==publication.fighters[0].name_1||token[4]!==publication.fighters[1].name_1||publication.at>now)fail();
    if(actor.lastShare&&now-actor.lastShare<VIDEO_RULES.shareSeconds)fail('您分享速度过快，请稍后再试');
    if(stats.shares===0x7fffffff||now>0x7fffffff-VIDEO_CHAT_SECONDS)fail();
    const publicationKey=key(actor.zone,actor.rid,now);if(p.repo.getGlobal(publicationKey)!==undefined||p.repo.getGlobal(sealKey(publicationKey))!==undefined)fail();
    actor.lastShare=now;stats.shares++;saveVideoState(ctx,actor,stats);
    const entry:Publication={version:1,zone:actor.zone,rid:actor.rid,id,at:now,until:now+VIDEO_CHAT_SECONDS,confirmed:false,message:structuredClone(message)};
    write(ctx,publicationKey,entry);decode(ctx,JSON.stringify(entry));
    beforeCommit?.();
  });
}
export function confirmVideoChat(ctx:GameContext,id:number):number {
  return ctx.world.deps.repo.transaction(()=>{
    const actor=videoActor(ctx),{stats}=videoCounters(ctx,id,actor),now=writableVideoState(ctx,actor,stats),k=key(actor.zone,actor.rid,actor.lastShare),raw=ctx.world.deps.repo.getGlobal(k);
    if(raw===undefined)fail('请先通过聊天发布录像链接');const entry=decode(ctx,raw);
    if(entry.id!==id||entry.rid!==actor.rid||entry.at!==actor.lastShare||entry.confirmed||now<entry.at||now-entry.at>30||entry.message.platform!==ctx.world.deps.config.platform)fail('录像分享凭据无效或已确认');
    entry.confirmed=true;write(ctx,k,entry);saveVideoState(ctx,actor,stats);return stats.shares;
  });
}
export function videoChatVisible(ctx:GameContext,message:Record<string,any>):boolean {
  try{
    const raw=ctx.world.deps.repo.getGlobal(key(ctx.session.player!.row.zone_id,Number(message.rid),message.sendtime));if(raw===undefined)return false;
    const entry=decode(ctx,raw),now=ctx.world.now();
    return videoVisible(ctx,videoRecord(ctx,entry.id).publication)&&entry.message.msg===message.msg&&entry.message.channel===message.channel&&entry.message.platform===ctx.world.deps.config.platform&&
      entry.message._guildId===message._guildId&&entry.at<=now&&now<entry.until;
  }catch{return false;}
}
export function videoChatHistory(ctx:GameContext):Record<string,any>[] {
  const p=ctx.session.player!,rows=p.repo.db.all<{v:string}>('SELECT v FROM global_kv WHERE k LIKE ? ORDER BY CAST(json_extract(v,\'$.at\') AS INTEGER) DESC LIMIT 120',prefix(p.row.zone_id)+'%');
  return rows.map(r=>decode(ctx,r.v)).filter(e=>videoChatVisible(ctx,e.message)).map(e=>e.message).reverse();
}
