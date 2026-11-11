/** Durable event cutoff: a previously ended event cannot be reopened by another role's clock rollback. */
import {createHash} from 'node:crypto';import {isDeepStrictEqual} from 'node:util';
import type {GameContext} from '../types.ts';import type {Repo} from '../../db/repo.ts';import type {MirrorOccurrence} from './duanMirrorState.ts';
type MirrorWorld=GameContext['world'];
interface Clock {version:1;zone:number;closed:Record<string,{start:number;end:number}>}
const remembered=new WeakMap<Repo,Map<number,Clock>>();
// An observed cutoff must keep refusing entry even if its durable transaction fails.
// Keep this intent separate from verified SQL so a repaired store can still be retried.
const pending=new WeakMap<Repo,Map<number,Map<string,MirrorOccurrence>>>();
function intents(world:MirrorWorld):Map<string,MirrorOccurrence> {
 const {repo,config}=world.deps;let zones=pending.get(repo);if(!zones){zones=new Map();pending.set(repo,zones);}let events=zones.get(config.zoneId);if(!events){events=new Map();zones.set(config.zoneId,events);}return events;
}
const fail=():never=>{throw Error('镜像活动全局截止存档来源异常');};
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const validEvent=(v:unknown):v is MirrorOccurrence=>object(v)&&typeof v.id==='string'&&/^[-a-zA-Z0-9_]{1,80}$/.test(v.id)&&Number.isSafeInteger(v.start)&&v.start>=0&&Number.isSafeInteger(v.end)&&v.end>v.start&&v.end<=0x7fffffff;
export const mirrorClockKey=(world:MirrorWorld)=>`mirror:clock:${world.deps.config.zoneId}`;
export const mirrorClosedKey=(world:MirrorWorld,id:string)=>`mirror:clock-closed:${world.deps.config.zoneId}:${id}`;
const digest=(event:MirrorOccurrence)=>createHash('sha256').update(JSON.stringify({id:event.id,start:event.start,end:event.end})).digest('hex');
function read(world:MirrorWorld):Clock {
 const {repo,config}=world.deps,zone=config.zoneId;if(!Number.isSafeInteger(zone)||zone<1||zone>0xffffffff)fail();
 const raw=repo.getGlobal(mirrorClockKey(world)),prefix=`mirror:clock-closed:${zone}:`,fences=repo.db.all<{k:string;v:string}>('SELECT k,v FROM global_kv WHERE k LIKE ?',prefix+'%');let value:Clock;
 if(raw===undefined){if(fences.length)fail();value={version:1,zone,closed:{}};}else{
  try{value=JSON.parse(raw);}catch{fail();}
  if(!object(value)||value.version!==1||value.zone!==zone||!object(value.closed)||Object.keys(value.closed).length!==fences.length)fail();
  for(const [id,event]of Object.entries(value.closed)){if(!object(event)||Object.keys(event).length!==2||!validEvent({id,...event})||fences.find(f=>f.k===prefix+id)?.v!==digest({id,start:event.start,end:event.end}))fail();}
 }
 let zones=remembered.get(repo);if(!zones){zones=new Map();remembered.set(repo,zones);}const before=zones.get(zone);
 for(const [id,event]of Object.entries(before?.closed??{}))if(!Object.hasOwn(value.closed,id)||!isDeepStrictEqual(value.closed[id],event))fail();
 zones.set(zone,structuredClone(value));return value;
}
function matches(world:MirrorWorld,clock:Clock,event:MirrorOccurrence):void {
 if(!validEvent(event))fail();if(Object.hasOwn(clock.closed,event.id)&&!isDeepStrictEqual(clock.closed[event.id],{start:event.start,end:event.end}))fail();
 const intent=intents(world).get(event.id);if(intent&&!isDeepStrictEqual(intent,event))fail();
}
export function assertMirrorSchedule(world:MirrorWorld,event:MirrorOccurrence):void {matches(world,read(world),event);}
/** Read-only during an open period. Legacy paid evidence fails closed until the owning sweep restores its marker. */
export function mirrorCutoffClosed(world:MirrorWorld,event:MirrorOccurrence):boolean {
 const clock=read(world);matches(world,clock,event);
 if([...Object.values(clock.closed),...intents(world).values()].some(old=>old.start<event.end&&event.start<old.end))return true;
 const rows=world.deps.repo.db.all<{k:string}>('SELECT k FROM global_kv WHERE k LIKE ?',`mirror:settlement:${world.deps.config.zoneId}:%`);
 if(rows.some(r=>r.k.endsWith(':'+event.id)))throw Error('镜像活动已有结算收据，等待恢复全局截止记录');return false;
}
/** Called outside player transactions by status/heartbeat/owning preflight, or after verified dual paid receipts. */
export function observeMirrorCutoff(world:MirrorWorld,event:MirrorOccurrence,verifiedPaid=false):void {
 const before=read(world);matches(world,before,event);const waiting=intents(world);
 if(Object.hasOwn(before.closed,event.id)){waiting.delete(event.id);return;}
 if(world.now()<event.end&&!verifiedPaid&&!waiting.has(event.id))return;
 waiting.set(event.id,structuredClone(event));
 world.deps.repo.transaction(()=>{
  const current=read(world);matches(world,current,event);if(Object.hasOwn(current.closed,event.id))return;
  const next:Clock={...current,closed:{...current.closed,[event.id]:{start:event.start,end:event.end}}};
  world.deps.repo.setGlobal(mirrorClockKey(world),JSON.stringify(next));world.deps.repo.setGlobal(mirrorClosedKey(world,event.id),digest(event));
 });
 // Only remember an appended closure after the two durable rows commit successfully.
 read(world);waiting.delete(event.id);
}
