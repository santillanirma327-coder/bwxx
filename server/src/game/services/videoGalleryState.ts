/** Fresh SQL state, independent of Player's pending modules. All multi-record writes share one transaction. */
import type {GameContext} from '../types.ts';
import {VIDEO_RULES,VideoGalleryError,videoCalendar} from './videoGalleryRules.ts';
import {videoRecord,videoHash} from './videoGalleryRecords.ts';
import {WarlordsVideoRead} from './videoGalleryWarlords.ts';

export interface VideoLike {id:number;at:number}
export interface VideoActor {version:1;zone:number;rid:number;observed:number;likes:VideoLike[];stored:number[];lastPlay:number;lastShare:number}
export interface VideoStats {version:1;zone:number;id:number;observed:number;likers:{rid:number;at:number}[];plays:number;shares:number}
export const videoActorKey=(zone:number,rid:number)=>`video:actor:${zone}:${rid}`;
export const videoStatsKey=(zone:number,id:number)=>`video:stats:${zone}:${id}`;
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fail=(msg='录像互动存档异常，请保留原档修复'):never=>{throw new VideoGalleryError(msg);};
function read(ctx:GameContext,key:string):unknown {
  const repo=ctx.world.deps.repo,raw=repo.getGlobal(key),seal=repo.getGlobal(key+':seal');
  if(raw===undefined){if(seal!==undefined)fail();return;}
  if(seal!==videoHash(raw))fail();
  try{return JSON.parse(raw);}catch{fail();}
}
export function videoActor(ctx:GameContext,rid=ctx.session.player!.rid):VideoActor {
  const zone=ctx.session.player!.row.zone_id,value=read(ctx,videoActorKey(zone,rid));
  if(value===undefined)return{version:1,zone,rid,observed:0,likes:[],stored:[],lastPlay:0,lastShare:0};
  if(!object(value)||value.version!==1||value.zone!==zone||value.rid!==rid||!integer(value.observed)||!integer(value.lastPlay,0,value.observed)||!integer(value.lastShare,0,value.observed)||
    !Array.isArray(value.likes)||value.likes.length>100000||!Array.isArray(value.stored)||value.stored.length>VIDEO_RULES.collectionLimit)fail();
  const liked=new Set<number>(),days=new Map<string,number>();let last=0;
  for(const like of value.likes){
    if(!object(like)||!integer(like.id,1,Number.MAX_SAFE_INTEGER)||liked.has(like.id)||!integer(like.at,last,value.observed))fail();liked.add(like.id);last=like.at;
    const day=videoCalendar(like.at).day,n=(days.get(day)??0)+1;if(n>VIDEO_RULES.dailyLikes)fail();days.set(day,n);
  }
  const stored=new Set<number>();for(const id of value.stored){if(!integer(id,1,Number.MAX_SAFE_INTEGER)||stored.has(id))fail();stored.add(id);}
  return structuredClone(value) as VideoActor;
}
export function videoStats(ctx:GameContext,id:number):VideoStats {
  const zone=ctx.session.player!.row.zone_id,value=read(ctx,videoStatsKey(zone,id));
  if(value===undefined)return{version:1,zone,id,observed:0,likers:[],plays:0,shares:0};
  if(!object(value)||value.version!==1||value.zone!==zone||value.id!==id||!integer(value.observed)||!integer(value.plays)||!integer(value.shares)||!Array.isArray(value.likers)||value.likers.length>100000)fail();
  const rids=new Set<number>();let last=0;
  for(const like of value.likers){
    if(!object(like)||!integer(like.rid,1,Number.MAX_SAFE_INTEGER)||rids.has(like.rid)||!integer(like.at,last,value.observed))fail();rids.add(like.rid);last=like.at;
  }
  return structuredClone(value) as VideoStats;
}
/** A like must exist in both the owner ledger and the record ledger, at precisely the same time. */
export function assertVideoLikes(ctx:GameContext,actor:VideoActor,read=new WarlordsVideoRead(ctx)):void {
  for(const like of actor.likes){videoRecord(ctx,like.id,read);const stats=videoStats(ctx,like.id);if(stats.likers.find(l=>l.rid===actor.rid)?.at!==like.at)fail();}
}
export function videoCounters(ctx:GameContext,id:number,actor:VideoActor) {
  const stats=videoStats(ctx,id),ownLike=actor.likes.find(l=>l.id===id),recordLike=stats.likers.find(l=>l.rid===actor.rid);
  if(ownLike?.at!==recordLike?.at)fail();
  for(const like of stats.likers){const source=videoActor(ctx,like.rid);if(source.likes.find(l=>l.id===id)?.at!==like.at)fail();}
  return{stats,play_num:stats.plays,share_num:stats.shares,like_num:stats.likers.length,had_liked:ownLike?1:0,had_stored:actor.stored.includes(id)?1:0};
}
export function videoLikesLeft(ctx:GameContext,actor=videoActor(ctx)):number {
  assertVideoLikes(ctx,actor);const now=ctx.world.now(),day=videoCalendar(now).day;
  if(now<actor.observed)return 0;
  return VIDEO_RULES.dailyLikes-actor.likes.filter(l=>videoCalendar(l.at).day===day).length;
}
export function saveVideoState(ctx:GameContext,actor:VideoActor,stats?:VideoStats):void {
  const repo=ctx.world.deps.repo,write=(key:string,value:unknown)=>{const raw=JSON.stringify(value);repo.setGlobal(key,raw);repo.setGlobal(key+':seal',videoHash(raw));};
  write(videoActorKey(actor.zone,actor.rid),actor);
  if(stats)write(videoStatsKey(stats.zone,stats.id),stats);
}
export function writableVideoState(ctx:GameContext,actor:VideoActor,stats?:VideoStats):number {
  const now=ctx.world.now();videoCalendar(now);if(now<Math.max(actor.observed,stats?.observed??0))fail('服务器时间早于录像互动记录');
  assertVideoLikes(ctx,actor);actor.observed=now;if(stats)stats.observed=now;return now;
}
export function likeVideo(ctx:GameContext,id:number):number {
  return ctx.world.deps.repo.transaction(()=>{
    const source=videoRecord(ctx,id),actor=videoActor(ctx),{stats}=videoCounters(ctx,id,actor),now=writableVideoState(ctx,actor,stats);
    if(source.publication.at>now)fail('录像尚未公开');
    if(source.publication.fighters.some(f=>f.role_id_1===actor.rid))fail('不能给自己参与的录像点赞');
    if(actor.likes.some(l=>l.id===id))fail('这场录像已经点赞');
    if(videoLikesLeft(ctx,actor)<1)fail('今日剩余点赞数量不足');
    if(actor.likes.length&&now-actor.likes.at(-1)!.at<VIDEO_RULES.likeSeconds)fail('点赞过于频繁');
    if(actor.likes.length>=100000||stats.likers.length>=100000)fail('录像点赞记录已达上限');
    actor.likes.push({id,at:now});stats.likers.push({rid:actor.rid,at:now});saveVideoState(ctx,actor,stats);return stats.likers.length;
  });
}
export function collectVideo(ctx:GameContext,id:number,type:unknown):void {
  if(type!==1&&type!==2)fail('收藏参数无效');
  ctx.world.deps.repo.transaction(()=>{
    const source=videoRecord(ctx,id),actor=videoActor(ctx);videoCounters(ctx,id,actor);const now=writableVideoState(ctx,actor),present=actor.stored.includes(id);
    if(source.publication.at>now)fail('录像尚未公开');
    if(type===1){if(present)fail('已收藏该录像');if(actor.stored.length>=VIDEO_RULES.collectionLimit)fail('收藏数量已达上限');actor.stored.push(id);}
    else {if(!present)fail('尚未收藏该录像');actor.stored=actor.stored.filter(n=>n!==id);}
    saveVideoState(ctx,actor);
  });
}
/** Playback changes only durable gallery counters, never original combat or its live acknowledgement. */
export function countVideoPlay(ctx:GameContext,id:number):number {
  return ctx.world.deps.repo.transaction(()=>{
    const source=videoRecord(ctx,id),actor=videoActor(ctx),{stats}=videoCounters(ctx,id,actor),now=writableVideoState(ctx,actor,stats);
    if(now<source.publication.at)fail('录像时间异常');
    if(actor.lastPlay&&now-actor.lastPlay<VIDEO_RULES.playSeconds)fail('您的播放速度过快，请稍后再试');
    if(stats.plays===0x7fffffff)fail('录像播放次数已达上限');actor.lastPlay=now;stats.plays++;saveVideoState(ctx,actor,stats);return stats.plays;
  });
}
