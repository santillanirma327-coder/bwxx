/** Mirror foundation. Occurrences are explicit; the historical event never repeats itself. */
import type {GameContext} from '../types.ts';
import type {Repo} from '../../db/repo.ts';
import {isDeepStrictEqual} from 'node:util';
import {duanQuota,duanDay,type DuanQuota,type DuanProgress} from './duanRules.ts';
export interface MirrorOccurrence {id:string;start:number;end:number}
export interface MirrorCompetition {quota:DuanQuota;progress:DuanProgress;rewards:number[]}
export interface MirrorTeam {start:number;end:number;source:number;positions?:Record<string,number>;observedAt:number;competition?:MirrorCompetition}
export interface MirrorSave {version:1;events:Record<string,MirrorTeam>}
export const MIRROR_SLOT=-1; // Local reserved wire identity; original allocation is unknown.
// Start-of-day is only a closed historical marker: the maintenance completion instant is unproven.
const historical:MirrorOccurrence={id:'original-20200813',start:1597248000,end:1598889600};
const occurrences=new WeakMap<GameContext['world'],MirrorOccurrence>();
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fail=():never=>{throw Error('镜像段位赛存档来源异常');};
function occurrence(v:unknown):asserts v is MirrorOccurrence {
 if(!object(v)||typeof v.id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(v.id)||!Number.isSafeInteger(v.start)||!Number.isSafeInteger(v.end)||v.start<0||v.end<=v.start||v.end>0x7fffffff)fail();
}
/** Explicit server-side scheduling, used only by an owning activity or isolated acceptance boot. */
export function configureMirrorOccurrence(world:GameContext['world'],value:MirrorOccurrence):void {occurrence(value);occurrences.set(world,structuredClone(value));}
export function mirrorOccurrence(ctx:GameContext):MirrorOccurrence {return {...(occurrences.get(ctx.world)??historical)};}
export function assertMirrorSave(value:unknown,previous?:unknown):asserts value is MirrorSave|undefined {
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
   }
  }
 }
 if(previous!==undefined){assertMirrorSave(previous);if(value===undefined)fail();for(const [id,e]of Object.entries(previous.events)){
  const next=value.events[id];if(!next||next.start!==e.start||next.end!==e.end||next.observedAt<e.observedAt)fail();
  if(e.competition){
   const old=e.competition,n=next.competition;if(!n||n.progress.maxLevel<old.progress.maxLevel||old.rewards.some((r,i)=>n.rewards[i]!==r)||n.quota.day<old.quota.day)fail();
   if(n.quota.day===old.quota.day){for(const key of ['freeUsed','bought','paidUsed'] as const)if(n.quota[key]<old.quota[key])fail();}
   else if(n.quota.day!==duanDay(next.observedAt))fail();
  }
  // Expired activity snapshots cannot be rewritten while a later activity is being played.
  if(Object.values(value.events).some(other=>other.start>=e.end)&&!isDeepStrictEqual(e,next))fail();
 }}
}
export function installMirrorValidator(repo:Repo):void {repo.setModuleValidator('kfLolMirror',assertMirrorSave);}
export function mirrorSource(ctx:GameContext):MirrorSave|undefined {
 const p=ctx.session.player!;installMirrorValidator(p.repo);const pending=p.readValidated<MirrorSave>('kfLolMirror',assertMirrorSave);
 p.assertModuleSource('kfLolMirror');return pending;
}
export function mirrorGate(ctx:GameContext):MirrorOccurrence {
 const event=mirrorOccurrence(ctx),now=ctx.world.now();
 if(now<event.start||now>=event.end)throw Error('镜像段位赛活动尚未开放或已结束');
 if(!Number.isSafeInteger(ctx.session.player!.lev)||ctx.session.player!.lev<100||!Number.isSafeInteger(ctx.world.deps.config.worldLevel)||ctx.world.deps.config.worldLevel<100)throw Error('角色和世界等级达到100级开放镜像段位赛');
 return event;
}
/** Detached activity projection without hero defaults or ordinary season dependencies. */
export function mirrorActivity(ctx:GameContext):{save:MirrorSave;team:MirrorTeam;event:MirrorOccurrence} {
 const event=mirrorGate(ctx),save=structuredClone(mirrorSource(ctx)??{version:1,events:{}}) as MirrorSave;
 const team=save.events[event.id]??{start:event.start,end:event.end,source:0,observedAt:ctx.world.now()};
 if(team.start!==event.start||team.end!==event.end||ctx.world.now()<team.observedAt)fail();
 save.events[event.id]=team;return{save,team,event};
}
/** Owning mutation supplies an active occurrence and commits the whole activity atomically. */
export function saveMirrorActivity(ctx:GameContext,save:MirrorSave,team:MirrorTeam):void {
 team.observedAt=ctx.world.now();assertMirrorSave(save,mirrorSource(ctx));ctx.session.player!.set('kfLolMirror',save);
}
