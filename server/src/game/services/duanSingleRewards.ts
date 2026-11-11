/** Once per complete ranked match, including all king encounters, in the caller's transaction. */
import {createHash} from 'node:crypto';import {isDeepStrictEqual} from 'node:util';
import type {GameContext} from '../types.ts';import type {Repo} from '../../db/repo.ts';import type {DuanSave,DuanBattle,DuanSnapshot} from './duanState.ts';
import {duanGains} from './duanRules.ts';import {grantDuanRewards} from './duanRewards.ts';
import {assertDuanSingleReward,assertDuanSingleBinding,duanSingleFailure,type DuanSingleReward} from './duanSingleRewardEvidence.ts';
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
type Identity=Pick<DuanSingleReward,'owner'|'zone'|'nonce'|'season'>;
export const duanSingleReservedKey=(r:Identity)=>`duan:single-reserved:${r.zone}:${r.owner}:${r.season.anchor}:${r.season.id}:${r.nonce}`;
export const duanSinglePaidKey=(r:Identity)=>`duan:single-paid:${r.zone}:${r.owner}:${r.season.anchor}:${r.season.id}:${r.nonce}`;
function sealed(repo:Repo,r:DuanSingleReward):void {assertDuanSingleReward(r);if(repo.getGlobal(duanSingleReservedKey(r))!==hash(r))duanSingleFailure();}
export function prepareDuanSingleReward(ctx:GameContext,s:DuanSave,nonce:number,kind:1|2):DuanSingleReward {
 const raw=ctx.world.deps.data.record<Record<string,unknown>>('kfdan_data','1',15)?.val;if(typeof raw!=='string'||!raw.length||!/^[\s\d,\[\]{}]+$/.test(raw))duanSingleFailure();let rows:unknown;try{rows=JSON.parse(raw.replaceAll('{','[').replaceAll('}',']'));}catch{duanSingleFailure();}
 if(!Array.isArray(rows)||rows.length!==3||rows.some(r=>!Array.isArray(r)||r.length!==3))duanSingleFailure();
 const reward:DuanSingleReward={policy:1,owner:ctx.session.player!.rid,zone:ctx.session.player!.row.zone_id,nonce,kind,season:{...s.season},items:rows.map(([base_id,bind,num])=>({base_id,bind,num}))};assertDuanSingleReward(reward);duanGains(ctx.world.deps.data,Object.fromEntries(reward.items.map((item,i)=>[i,{type:'gain',label:'item',...item}])));return reward;
}
export function saveDuanSingleReservation(repo:Repo,r:DuanSingleReward|undefined):void {if(r===undefined)return;assertDuanSingleReward(r);const key=duanSingleReservedKey(r);if(repo.getGlobal(key)!==undefined)duanSingleFailure();repo.setGlobal(key,hash(r));}
export function grantDuanSingleReward(ctx:GameContext,r:DuanSingleReward|undefined):void {if(r===undefined)return;sealed(ctx.session.player!.repo,r);if(ctx.session.player!.repo.getGlobal(duanSinglePaidKey(r))!==undefined)duanSingleFailure();grantDuanRewards(ctx,duanGains(ctx.world.deps.data,Object.fromEntries(r.items.map((item,i)=>[i,{type:'gain',label:'item',...item}]))));}
const receipt=(s:DuanSnapshot,b:DuanBattle)=>hash({season:s.season,battle:b});
export function saveDuanSingleReceipt(repo:Repo,s:DuanSnapshot,b:DuanBattle):void {if(b.singleReward===undefined)return;const key=duanSinglePaidKey(b.singleReward);if(repo.getGlobal(key)!==undefined)duanSingleFailure();repo.setGlobal(key,receipt(s,b));}
/** New values/owning reads audit orphans; Repo's first old-SQL check can precede the appended result. */
export function assertDuanSingleReceipts(repo:Repo,save:DuanSave|undefined,owner?:number,zone?:number,auditOrphans=false):void {
 const expected=new Set<string>(),groups=new Set<string>();if(owner!==undefined&&zone!==undefined)groups.add(`duan:single-paid:${zone}:${owner}:`);
 const p=save?.match?.prepared;if(p){if(p.singleReward){assertDuanSingleBinding(p.singleReward,p.owner,p.nonce,p.kind,save!.season);if(owner!==undefined&&p.singleReward.owner!==owner||zone!==undefined&&p.singleReward.zone!==zone)duanSingleFailure();sealed(repo,p.singleReward);}else if(repo.getGlobal(duanSingleReservedKey({owner:p.owner,zone:zone??p.roles[0].zone_id,nonce:p.nonce,season:save!.season}))!==undefined)duanSingleFailure();}
 for(const s of save?[save,...save.archive]:[])for(const b of s.battles??[]){
  const r=b.singleReward;if(r!==undefined){assertDuanSingleBinding(r,r.owner,b.nonce,b.kind,s.season);if(owner!==undefined&&r.owner!==owner||zone!==undefined&&r.zone!==zone)duanSingleFailure();sealed(repo,r);}
  for(const [i,id]of b.recordIds.entries()){
   const row=repo.db.get<{data:string;rid:number;zone_id:number}>('SELECT data,rid,zone_id FROM battle_record WHERE id=?',id);if(!row){if(r!==undefined)duanSingleFailure();continue;}let record:any;try{record=JSON.parse(row.data);}catch{duanSingleFailure();}
   if(record.mirror!==undefined||record.mirrorReward!==undefined)duanSingleFailure();
   if(r===undefined){if(record.singleReward!==undefined||repo.getGlobal(duanSingleReservedKey({owner:row.rid,zone:row.zone_id,nonce:b.nonce,season:s.season}))!==undefined||repo.getGlobal(duanSinglePaidKey({owner:row.rid,zone:row.zone_id,nonce:b.nonce,season:s.season}))!==undefined)duanSingleFailure();continue;}
   if(row.rid!==r.owner||row.zone_id!==r.zone||record.type!==18||record.duan?.owner!==r.owner||record.duan?.nonce!==b.nonce||record.duan?.kind!==b.kind||record.duan?.season!==s.season.id||record.duan?.index!==i+1||!isDeepStrictEqual(record.singleReward,r)||hash(record)!==b.recordHashes[i])duanSingleFailure();
  }
  if(r){const key=duanSinglePaidKey(r);if(repo.getGlobal(key)!==receipt(s,b))duanSingleFailure();expected.add(key);if(auditOrphans)groups.add(`duan:single-paid:${r.zone}:${r.owner}:`);}
 }
 for(const prefix of groups)for(const row of repo.db.all<{k:string}>('SELECT k FROM global_kv WHERE k LIKE ?',prefix+'%'))if(!expected.has(row.k))duanSingleFailure();
}
