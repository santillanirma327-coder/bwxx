/** Mirror foundation. Occurrences are explicit; the historical event never repeats itself. */
import type {GameContext} from '../types.ts';
import type {Repo} from '../../db/repo.ts';
import {isDeepStrictEqual} from 'node:util';
export interface MirrorOccurrence {id:string;start:number;end:number}
export interface MirrorTeam {start:number;end:number;source:number;positions?:Record<string,number>;observedAt:number}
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
  }
 }
 if(previous!==undefined){assertMirrorSave(previous);if(value===undefined)fail();for(const [id,e]of Object.entries(previous.events)){
  const next=value.events[id];if(!next||next.start!==e.start||next.end!==e.end||next.observedAt<e.observedAt)fail();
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
