/** Mirror foundation. Occurrences are explicit; the historical event never repeats itself. */
import type {GameContext} from '../types.ts';
import type {Repo} from '../../db/repo.ts';
import {isDeepStrictEqual} from 'node:util';
import {duanQuota,duanDay,type DuanQuota,type DuanProgress} from './duanRules.ts';
import {assertMirrorCombatEnvelope,type MirrorPrepared} from './duanMirrorEvidence.ts';
import type {DuanBattle} from './duanState.ts';
import {createHash} from 'node:crypto';
import {assertMirrorSchedule,mirrorCutoffClosed} from './duanMirrorClock.ts';
import {assertMirrorSingleReceipts} from './duanMirrorSingleRewards.ts';import {assertMirrorRewardBinding,mirrorRewardIndex} from './duanMirrorSingleRewardEvidence.ts';
export interface MirrorOccurrence {id:string;start:number;end:number}
export interface MirrorCompetition {
 quota:DuanQuota;progress:DuanProgress;rewards:number[];nonce?:number;skip?:number;
 match?:{nonce:number;expires:number;skip:number;prepared:MirrorPrepared};
 battles?:DuanBattle[];playback?:{nonce:number;seen:number[]};
 settlement?:{cutoff:number;level:number;mailId:number;attachmentHash:string};
}
export interface MirrorTeam {start:number;end:number;source:number;positions?:Record<string,number>;observedAt:number;competition?:MirrorCompetition}
export interface MirrorSave {version:1;events:Record<string,MirrorTeam>}
export const MIRROR_SLOT=-1; // Local reserved wire identity; original allocation is unknown.
// Start-of-day is only a closed historical marker: the maintenance completion instant is unproven.
const historical:MirrorOccurrence={id:'original-20200813',start:1597248000,end:1598889600};
const occurrences=new WeakMap<GameContext['world'],MirrorOccurrence>();
const contexts=new WeakMap<GameContext,MirrorOccurrence>(),clocks=new WeakMap<Repo,()=>number>();
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fail=():never=>{throw Error('镜像段位赛存档来源异常');};
function occurrence(v:unknown):asserts v is MirrorOccurrence {
 if(!object(v)||typeof v.id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(v.id)||!Number.isSafeInteger(v.start)||!Number.isSafeInteger(v.end)||v.start<0||v.end<=v.start||v.end>0x7fffffff)fail();
}
/** Explicit server-side scheduling, used only by an owning activity or isolated acceptance boot. */
export function configureMirrorOccurrence(world:GameContext['world'],value:MirrorOccurrence):void {occurrence(value);assertMirrorSchedule(world,value);occurrences.set(world,structuredClone(value));}
export function mirrorOccurrence(ctx:GameContext):MirrorOccurrence {return {...(contexts.get(ctx)??occurrences.get(ctx.world)??historical)};}
/** An owning historical operation scopes its event without mutating the world's current schedule. */
export function mirrorEventContext(ctx:GameContext,event:MirrorOccurrence):GameContext {occurrence(event);const scoped={...ctx};contexts.set(scoped,{...event});return scoped;}
function retainClosedEvent(before:MirrorTeam,after:MirrorTeam):void {
 const {observedAt:_at,competition:old,...base}=before,{observedAt:_nextAt,competition:next,...nextBase}=after;
 if(!isDeepStrictEqual(base,nextBase))fail();if(!old){if(next)fail();return;}if(!next)fail();
 const expected=structuredClone(old);
 if(old.match&&!next.match){
  const prior=old.battles??[],added=next.battles?.at(-1),prepared=old.match.prepared;
  if(!added||next.battles!.length!==prior.length+1||!isDeepStrictEqual(next.battles!.slice(0,-1),prior)||added.nonce!==old.match.nonce||added.opponentId!==prepared.opponentId||added.time!==prepared.records[0].start_time||added.win!==prepared.result.win||!isDeepStrictEqual(added.old,old.progress)||!isDeepStrictEqual(added.next,next.progress)||added.recordHashes[0]!==createHash('sha256').update(JSON.stringify(prepared.records[0])).digest('hex')||next.playback?.nonce!==added.nonce)fail();
  expected.progress=next.progress;expected.battles=next.battles;delete expected.match;
 }
 const stable=(c:MirrorCompetition)=>{const {playback,settlement,...rest}=c;return rest;};
 if(!isDeepStrictEqual(stable(expected),stable(next)))fail();
}
export function assertMirrorSave(value:unknown,previous?:unknown,now?:number):asserts value is MirrorSave|undefined {
 if(value!==undefined){
  if(!object(value)||value.version!==1||!object(value.events))fail();
  for(const [id,e]of Object.entries(value.events)){
   if(!object(e))fail();occurrence({id,start:e.start,end:e.end});
   if(!Number.isSafeInteger(e.source)||e.source<0||e.source>0x7fffffff||!Number.isSafeInteger(e.observedAt)||e.observedAt<e.start||e.observedAt>=e.end)fail();
   if(e.positions!==undefined){if(!object(e.positions)||Object.keys(e.positions).length>6)fail();const ids=new Set<number>();for(const [pos,id]of Object.entries(e.positions)){
    if(!/^[1-6]$/.test(pos)||!Number.isSafeInteger(id)||Number(id)!==MIRROR_SLOT&&(Number(id)<1||Number(id)>0x7fffffff)||ids.has(Number(id))||id===MIRROR_SLOT&&!e.source)fail();ids.add(Number(id));
   }}
   if(e.competition!==undefined){
    const c=e.competition,p=c?.progress;if(!object(c)||!object(p))fail();duanQuota(c.quota,e.observedAt,5,5);
    if(c.quota.day>duanDay(e.observedAt))fail();
    for(const [key,min,max]of [['level',1,15],['maxLevel',p.level,15],['exp',0,32767],['cache',0,32767],['point',0,32767]] as const)if(!Number.isSafeInteger(p[key])||p[key]<min||p[key]>max)fail();
    if(!Array.isArray(p.adv)||p.adv.length>3||p.adv.some((n:unknown)=>![0,1,2].includes(n as number))||!Array.isArray(c.rewards)||c.rewards.some((n:unknown,i:number)=>n!==i+2||Number(n)>p.maxLevel))fail();
    if(c.nonce!==undefined&&(!Number.isSafeInteger(c.nonce)||c.nonce<0)||c.skip!==undefined&&![0,1].includes(c.skip))fail();
    if(c.battles!==undefined){
     if(!Array.isArray(c.battles)||c.battles.length>65535)fail();const nonces=new Set<number>(),ids=new Set<number>();
     for(const b of c.battles){
      if(!object(b)||b.kind!==1||!Number.isSafeInteger(b.nonce)||b.nonce<1||b.nonce>(c.nonce??0)||nonces.has(b.nonce)||!Number.isSafeInteger(b.time)||b.time<e.start||b.time>=e.end||typeof b.win!=='boolean'||!Number.isSafeInteger(b.opponentId)||b.opponentId<0||!object(b.old)||!object(b.next)||!Array.isArray(b.recordIds)||b.recordIds.length!==1||!Number.isSafeInteger(b.recordIds[0])||b.recordIds[0]<1||ids.has(b.recordIds[0])||!Array.isArray(b.recordHashes)||b.recordHashes.length!==1||!/^[a-f0-9]{64}$/.test(b.recordHashes[0]))fail();
      nonces.add(b.nonce);ids.add(b.recordIds[0]);
      if(b.mirrorReward!==undefined){assertMirrorRewardBinding(b.mirrorReward,b.mirrorReward.owner,b.nonce,{id,start:e.start,end:e.end});if(b.mirrorReward.index!==mirrorRewardIndex(b.win,b.old.level,b.next.level))fail();}
     }
    }
    if(c.match!==undefined){
     const m=c.match;if(!object(m)||!Number.isSafeInteger(m.expires)||m.expires<e.start||m.expires>0x7fffffff||![0,1].includes(m.skip))fail();assertMirrorCombatEnvelope(m.prepared);
     if(m.nonce!==c.nonce||m.nonce!==m.prepared.nonce||m.prepared.event!==id||m.prepared.start!==e.start||m.prepared.end!==e.end||!isDeepStrictEqual(m.prepared.old,p)||c.battles?.some(b=>b.nonce===m.nonce))fail();
    }
    if(c.playback!==undefined){const delivery=c.playback,b=c.battles?.find(b=>b.nonce===delivery?.nonce);if(!object(delivery)||!b||!Array.isArray(delivery.seen)||new Set(delivery.seen).size!==delivery.seen.length||delivery.seen.some(id=>!b.recordIds.includes(id)))fail();}
    if(c.settlement!==undefined){const r=c.settlement;if(!object(r)||r.cutoff!==e.end||!Number.isSafeInteger(r.level)||r.level!==p.level||r.level<1||r.level>15||!Number.isSafeInteger(r.mailId)||r.mailId<1||typeof r.attachmentHash!=='string'||!/^[a-f0-9]{64}$/.test(r.attachmentHash)||c.match||!c.battles?.length)fail();if(!previous?.events?.[id]?.competition?.settlement&&now!==undefined&&now<e.end)fail();}
   }
  }
 }
 if(previous!==undefined){assertMirrorSave(previous);if(value===undefined)fail();for(const [id,e]of Object.entries(previous.events)){
  const next=value.events[id];if(!next||next.start!==e.start||next.end!==e.end||next.observedAt<e.observedAt)fail();
  if(e.competition){
   const old=e.competition,n=next.competition;if(!n||n.progress.maxLevel<old.progress.maxLevel||old.rewards.some((r,i)=>n.rewards[i]!==r)||n.quota.day<old.quota.day)fail();
   if(n.quota.day===old.quota.day){for(const key of ['freeUsed','bought','paidUsed'] as const)if(n.quota[key]<old.quota[key])fail();}
   else if(n.quota.day!==duanDay(next.observedAt))fail();
   if((n.nonce??0)<(old.nonce??0))fail();
   if(old.match&&n.match?.nonce===old.match.nonce&&(!isDeepStrictEqual(n.match.prepared,old.match.prepared)||n.match.expires!==old.match.expires))fail();
   if(n.match&&!old.match&&n.match.nonce<=(old.nonce??0))fail();
   for(const b of old.battles??[])if(!isDeepStrictEqual(b,n.battles?.find(row=>row.nonce===b.nonce)))fail();
   if(old.playback?.nonce===n.playback?.nonce&&old.playback&&old.playback.seen.some(id=>!n.playback!.seen.includes(id)))fail();
   if(old.playback&&old.battles?.find(b=>b.nonce===old.playback!.nonce)?.recordIds.some(id=>!old.playback!.seen.includes(id))&&n.playback?.nonce!==old.playback.nonce)fail();
   if(old.settlement&&!isDeepStrictEqual(old.settlement,n.settlement)||!old.settlement&&n.settlement&&now!==undefined&&now<e.end)fail();
  }
  // Later events freeze old teams/rights; only a proven owed battle, receipt or playback ack may close.
  if(Object.values(value.events).some(other=>other.start>=e.end)&&!isDeepStrictEqual(e,next))retainClosedEvent(e,next);
 }}
}
export function installMirrorValidator(repo:Repo,clock?:()=>number):void {if(clock&&!clocks.has(repo))clocks.set(repo,clock);repo.setModuleValidator('kfLolMirror',(value,previous)=>{assertMirrorSave(value,previous,clocks.get(repo)?.());assertMirrorSingleReceipts(repo,value,undefined,undefined,previous!==undefined);});}
export function mirrorSource(ctx:GameContext):MirrorSave|undefined {
 const p=ctx.session.player!;installMirrorValidator(p.repo,()=>ctx.world.now());
 // Keep the owning save validator's clock; readValidated would replace it with its read callback.
 const durable=p.repo.loadModule<unknown>(p.rid,'kfLolMirror',undefined);if(durable===undefined&&p.repo.listModules(p.rid).includes('kfLolMirror'))fail();assertMirrorSave(durable);
 const pending=p.read<MirrorSave>('kfLolMirror');assertMirrorSave(pending,durable,ctx.world.now());
 // Retained-battle checks above make the validated pending source include every durable receipt.
 // Audit that union once, then check the real source fingerprint below before returning it.
 assertMirrorSingleReceipts(p.repo,pending,p.rid,p.row.zone_id);
 p.assertModuleSource('kfLolMirror');for(const e of Object.values(pending?.events??{}))if(e.competition?.match?.prepared.owner!==undefined&&e.competition.match.prepared.owner!==p.rid)fail();return pending;
}
export function mirrorGate(ctx:GameContext,allowExpired=false):MirrorOccurrence {
 const event=mirrorOccurrence(ctx),now=ctx.world.now();
 if(now<event.start||!allowExpired&&now>=event.end)throw Error('镜像段位赛活动尚未开放或已结束');
 if(!allowExpired&&mirrorCutoffClosed(ctx.world,event))throw Error('镜像段位赛活动已全局关闭');
 if(!Number.isSafeInteger(ctx.session.player!.lev)||ctx.session.player!.lev<100||!Number.isSafeInteger(ctx.world.deps.config.worldLevel)||ctx.world.deps.config.worldLevel<100)throw Error('角色和世界等级达到100级开放镜像段位赛');
 return event;
}
/** Detached activity projection without hero defaults or ordinary season dependencies. */
export function mirrorActivity(ctx:GameContext,allowExpired=false):{save:MirrorSave;team:MirrorTeam;event:MirrorOccurrence} {
 const event=mirrorGate(ctx,allowExpired),save=structuredClone(mirrorSource(ctx)??{version:1,events:{}}) as MirrorSave;
 const team=save.events[event.id]??{start:event.start,end:event.end,source:0,observedAt:ctx.world.now()};
 if(team.start!==event.start||team.end!==event.end||!allowExpired&&ctx.world.now()<team.observedAt)fail();
 if(!save.events[event.id])for(const [id,other]of Object.entries(save.events)){
  if(id!==event.id&&other.start<event.end&&event.start<other.end)throw Error('镜像活动排期重叠');
  if(other.end<=event.start&&!other.competition?.settlement&&(other.competition?.match||other.competition?.battles?.length))throw Error('历史镜像活动尚未结算，请稍后重试');
 }
 if(!allowExpired&&team.competition?.settlement)throw Error('镜像段位赛活动已结算');
 save.events[event.id]=team;return{save,team,event};
}
/** Owning mutation supplies an active occurrence and commits the whole activity atomically. */
export function saveMirrorActivity(ctx:GameContext,save:MirrorSave,team:MirrorTeam):void {
 team.observedAt=Math.min(ctx.world.now(),team.end-1);assertMirrorSave(save,mirrorSource(ctx),ctx.world.now());ctx.session.player!.set('kfLolMirror',save);
}
