/** Mirror single-match payment is part of the caller's combat settlement transaction. */
import {isDeepStrictEqual} from 'node:util';import {createHash} from 'node:crypto';
import type {GameContext} from '../types.ts';import type {Repo} from '../../db/repo.ts';import type {MirrorSave,MirrorOccurrence} from './duanMirrorState.ts';import type {DuanBattle} from './duanState.ts';
import {duanGains} from './duanRules.ts';import {grantDuanRewards} from './duanRewards.ts';
import {assertMirrorSingleReward,assertMirrorRewardBinding,mirrorRewardIndex,mirrorRewardFailure,type MirrorSingleReward} from './duanMirrorSingleRewardEvidence.ts';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const mirrorSinglePaidKey=(r:Pick<MirrorSingleReward,'zone'|'owner'|'event'|'nonce'>)=>`mirror:single-paid:${r.zone}:${r.owner}:${r.event.id}:${r.nonce}`;
export const mirrorSingleReservedKey=(r:Pick<MirrorSingleReward,'zone'|'owner'|'event'|'nonce'>)=>`mirror:single-reserved:${r.zone}:${r.owner}:${r.event.id}:${r.nonce}`;
function sealed(repo:Repo,r:MirrorSingleReward):void {assertMirrorSingleReward(r);if(repo.getGlobal(mirrorSingleReservedKey(r))!==hash(r))mirrorRewardFailure();}
/** Independent from the role's duplicated promise/digest, and retained after cancellation. */
export function saveMirrorSingleReservation(repo:Repo,r:MirrorSingleReward|undefined):void {if(r===undefined)return;assertMirrorSingleReward(r);const key=mirrorSingleReservedKey(r);if(repo.getGlobal(key)!==undefined)mirrorRewardFailure();repo.setGlobal(key,hash(r));}
export function prepareMirrorSingleReward(ctx:GameContext,event:MirrorOccurrence,nonce:number,win:boolean,oldLevel:number,nextLevel:number):MirrorSingleReward {
 const raw=ctx.world.deps.data.record<Record<string,unknown>>('act_kfdan_data','1',15)?.val;if(typeof raw!=='string'||!raw.length||!/^[\s\d,\[\]{}]+$/.test(raw))mirrorRewardFailure();let rows:unknown;try{rows=JSON.parse(raw.replaceAll('{','[').replaceAll('}',']'));}catch{mirrorRewardFailure();}
 if(!Array.isArray(rows)||rows.length!==3||rows.some(r=>!Array.isArray(r)||r.length!==3))mirrorRewardFailure();
 const reward:MirrorSingleReward={policy:1,owner:ctx.session.player!.rid,zone:ctx.session.player!.row.zone_id,nonce,event:{...event},pool:rows.map(([base_id,bind,num])=>({base_id,bind,num})),index:mirrorRewardIndex(win,oldLevel,nextLevel)};assertMirrorSingleReward(reward);
 duanGains(ctx.world.deps.data,Object.fromEntries(reward.pool.map((item,i)=>[i,{type:'gain',label:'item',...item}])));return reward;
}
function receipt(event:MirrorOccurrence,b:DuanBattle):string{return hash({event,battle:b});}
/** Must run before the new battle is saved. A receipt without its journal is never paid again. */
export function grantMirrorSingleReward(ctx:GameContext,reward:MirrorSingleReward|undefined):void {
 if(reward===undefined)return;sealed(ctx.session.player!.repo,reward);if(ctx.session.player!.repo.getGlobal(mirrorSinglePaidKey(reward))!==undefined)mirrorRewardFailure();
 const item=reward.pool[reward.index];grantDuanRewards(ctx,duanGains(ctx.world.deps.data,{type:'gain',label:'item',...item}));
}
/** After setting the pending battle, before the transaction flushes either state or economics. */
export function saveMirrorSingleReceipt(repo:Repo,event:MirrorOccurrence,b:DuanBattle):void {if(b.mirrorReward===undefined)return;const key=mirrorSinglePaidKey(b.mirrorReward);if(repo.getGlobal(key)!==undefined)mirrorRewardFailure();repo.setGlobal(key,receipt(event,b));}
/** Actual SQL and pending sources must agree with the independent payment journal and sealed record. */
export function assertMirrorSingleReceipts(repo:Repo,save:MirrorSave|undefined,owner?:number,zone?:number,auditOrphans=false):void {
 const expected=new Set<string>(),groups=new Set<string>();if(owner!==undefined&&zone!==undefined)groups.add(`mirror:single-paid:${zone}:${owner}:`);
 for(const [id,team]of Object.entries(save?.events??{})){const p=team.competition?.match?.prepared;if(!p)continue;if(p.mirrorReward){assertMirrorRewardBinding(p.mirrorReward,p.owner,p.nonce,{id,start:team.start,end:team.end});if(owner!==undefined&&p.mirrorReward.owner!==owner||zone!==undefined&&p.mirrorReward.zone!==zone)mirrorRewardFailure();sealed(repo,p.mirrorReward);}else if(repo.getGlobal(mirrorSingleReservedKey({owner:p.owner,zone:zone??p.roles[0].zone_id,event:{id,start:team.start,end:team.end},nonce:p.nonce}))!==undefined)mirrorRewardFailure();}
 for(const [id,team]of Object.entries(save?.events??{}))for(const b of team.competition?.battles??[]){
  const r=b.mirrorReward;if(r===undefined){if(owner!==undefined&&zone!==undefined&&repo.getGlobal(`mirror:single-paid:${zone}:${owner}:${id}:${b.nonce}`)!==undefined)mirrorRewardFailure();const row=repo.db.get<{data:string;rid:number;zone_id:number}>('SELECT data,rid,zone_id FROM battle_record WHERE id=?',b.recordIds[0]);if(row){let old:any;try{old=JSON.parse(row.data);}catch{mirrorRewardFailure();}if(old?.mirrorReward!==undefined||repo.getGlobal(mirrorSingleReservedKey({owner:row.rid,zone:row.zone_id,event:{id,start:team.start,end:team.end},nonce:b.nonce}))!==undefined)mirrorRewardFailure();}continue;}
  sealed(repo,r);
  assertMirrorRewardBinding(r,r.owner,b.nonce,{id,start:team.start,end:team.end});if(owner!==undefined&&r.owner!==owner||zone!==undefined&&r.zone!==zone||r.index!==mirrorRewardIndex(b.win,b.old.level,b.next.level))mirrorRewardFailure();
  const row=repo.db.get<{rid:number;zone_id:number;data:string}>('SELECT rid,zone_id,data FROM battle_record WHERE id=?',b.recordIds[0]);if(!row||row.rid!==r.owner||row.zone_id!==r.zone)mirrorRewardFailure();let record:any;try{record=JSON.parse(row.data);}catch{mirrorRewardFailure();}
  if(!isDeepStrictEqual(record.mirrorReward,r)||record.duan?.owner!==r.owner||record.duan?.nonce!==b.nonce||record.type!==18||hash(record)!==b.recordHashes[0])mirrorRewardFailure();
  const key=mirrorSinglePaidKey(r);if(repo.getGlobal(key)!==receipt({id,start:team.start,end:team.end},b))mirrorRewardFailure();expected.add(key);if(auditOrphans)groups.add(`mirror:single-paid:${r.zone}:${r.owner}:`);
 }
 // Repo validates old SQL before the new value. Only the new value and owning source reads
 // audit orphan receipts; old SQL may legitimately lack the just-appended result.
 for(const prefix of groups)for(const row of repo.db.all<{k:string}>('SELECT k FROM global_kv WHERE k LIKE ?',prefix+'%'))if(!expected.has(row.k))mirrorRewardFailure();
}
