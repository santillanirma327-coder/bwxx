/** Real type11 simulation exclusively from sealed qualification snapshots. No match/result/economy is saved here. */
import {createHash} from 'node:crypto';import {isDeepStrictEqual} from 'node:util';
import type {World} from '../world.ts';import type {Player} from '../player.ts';import type {GameContext} from '../types.ts';
import {makeBattleRecord,type BattleRecord} from './battle.ts';import {WARLORDS_RULES,warlordsSchedule,WarlordsRulesError} from './warlordsRules.ts';
import {readWarlordsRoster,warlordsFrozenUnits,warlordsRosterHash,type WarlordsRoster,type WarlordsEntrant} from './warlordsRoster.ts';
export interface WarlordsCombatSpec {start:number;stage:number;round:number;game:number;match:number;left:number;right:number;time:number}
export interface WarlordsPrepared {version:1;zone:number;rosterHash:string;spec:WarlordsCombatSpec;winner:number;record:BattleRecord;digest:string}
export const warlordsCombatHash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hash=warlordsCombatHash;
const integer=(v:unknown,min=1,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=():never=>{throw new WarlordsRulesError('逐鹿对战或冻结资格来源异常');};
const json=<T>(v:T):T=>JSON.parse(JSON.stringify(v,(_k,value)=>typeof value==='bigint'?value.toString():value));
function coordinates(world:World,spec:WarlordsCombatSpec,r:WarlordsRoster):void {
 if(!spec||!integer(spec.start)||!integer(spec.stage,1,6)||!integer(spec.round,1,spec.stage===1?7:1)||!integer(spec.game,1,spec.stage===1?1:3)||!integer(spec.match,1,spec.stage===1?64:16)||!integer(spec.left,1,Number.MAX_SAFE_INTEGER)||!integer(spec.right,1,Number.MAX_SAFE_INTEGER)||spec.left===spec.right||!integer(spec.time)||spec.time>world.now())fail();
 if(r.start!==spec.start||r.status!=='ready'||spec.time<r.observed||spec.time>=warlordsSchedule(r.anchor,r.start).next||!r.entrants.some(e=>e.row.rid===spec.left)||!r.entrants.some(e=>e.row.rid===spec.right))fail();
}
function source(world:World,spec:WarlordsCombatSpec):WarlordsRoster {
 if(!spec||!integer(spec.start))fail();const r=readWarlordsRoster(world.deps.repo,world.deps.config.zoneId,world.deps.config.openTime,spec.start);if(!r)fail();coordinates(world,spec,r);return r;
}
/** A minimal frozen identity deliberately throws on all live reads. Every combat input must be explicit. */
function identity(e:WarlordsEntrant):Player {
 const stop=()=>{throw new WarlordsRulesError('逐鹿模拟不能读取冻结后玩家状态');};
 return{row:structuredClone(e.row),rid:e.row.rid,name:e.row.name,lev:e.row.lev,sex:e.row.sex,read:stop,get:stop,peek:stop,readMany:stop,set:stop,markDirty:stop,flush:stop} as unknown as Player;
}
export function prepareWarlordsCombat(world:World,spec:WarlordsCombatSpec):WarlordsPrepared {
 return prepareWarlordsBatch(world,[spec])[0];
}
/** One synchronous batch shares only its freshly validated roster/digest; the next action reads SQL again. */
export function prepareWarlordsBatch(world:World,specs:readonly WarlordsCombatSpec[]):WarlordsPrepared[]{
 if(!Array.isArray(specs)||!specs.length||specs.length>64)fail();const r=source(world,specs[0]),digest=warlordsRosterHash(r),seen=new Set<string>();
 for(const s of specs){coordinates(world,s,r);const key=[s.stage,s.round,s.game,s.match].join(':');if(seen.has(key))fail();seen.add(key);}return specs.map(spec=>simulate(world,r,spec,digest));
}
function simulate(world:World,r:WarlordsRoster,spec:WarlordsCombatSpec,rosterHash:string):WarlordsPrepared {
 const a=r.entrants.find(e=>e.row.rid===spec.left)!,b=r.entrants.find(e=>e.row.rid===spec.right)!;
 const ours=warlordsFrozenUnits(a),foes=warlordsFrozenUnits(b),used=new Set(ours.map(u=>u.id));let next=900001;
 // The shared simulator keys HP by combat ID, so real roles with identical local hero IDs need aliases.
 for(const u of foes){while(used.has(next))next++;u.id=next++;}
 const p=identity(a),q=identity(b),frozenWorld={...world,deps:{...world.deps,config:{...world.deps.config,battle:r.battle}},now:()=>spec.time};
 const ctx={world:frozenWorld,session:{player:p},cmd:0,data:{},reply(){}} as unknown as GameContext;
 const record=makeBattleRecord(ctx,p,{type:11,pvp:true,stageId:0,sceneId:101,newbieProtection:false,maxRounds:WARLORDS_RULES.maxRounds,timeoutHigherDamage:true,
  ourUnits:ours,positions:a.positions,ourArtifacts:structuredClone(a.artifacts),ourHaloId:a.halo,ourPower:a.profile.fc,
  foeUnits:foes,foePlayer:q,foeArtifacts:structuredClone(b.artifacts),foeHaloId:b.halo});
 record.start_time=spec.time;record.role_list[0].looks=structuredClone(a.profile.looks);record.role_list[1].looks=structuredClone(b.profile.looks);
 const winner=record.result===1?spec.left:spec.right;
 (record as any).warlords={version:1,zone:r.zone,rosterHash,spec:structuredClone(spec),winner,profiles:[a.profile,b.profile]};
 const payload={version:1 as const,zone:r.zone,rosterHash,spec:structuredClone(spec),winner,record:json(record)};
 const prepared={...payload,digest:hash(payload)};assertWarlordsRecord(r,spec,prepared.record,winner,rosterHash);return prepared;
}
/** A saved preparation must still belong to its original sealed roster and wire-playable actual encounter. */
export function assertWarlordsPrepared(world:World,p:WarlordsPrepared):void {
 if(!p||p.version!==1)fail();const r=source(world,p.spec),{digest,...payload}=p;if(digest!==hash(payload)||p.zone!==r.zone||p.rosterHash!==warlordsRosterHash(r))fail();
 assertWarlordsRecord(r,p.spec,p.record,p.winner);
}
/** Read-only validation also works after clock rollback; the already published record remains historical evidence. */
export function assertWarlordsRecord(r:WarlordsRoster,spec:WarlordsCombatSpec,raw:unknown,winner:number,rosterHash=warlordsRosterHash(r)):void {
 const record=raw as any,a=r.entrants.find(e=>e.row.rid===spec.left),b=r.entrants.find(e=>e.row.rid===spec.right);if(!a||!b)fail();
 if(!record||record.type!==11||record.start_time!==spec.time||record.max_round!==20||!integer(record.round,1,20)||![0,1].includes(record.result)||winner!==(record.result===1?spec.left:spec.right)||!Array.isArray(record.round_list)||!record.round_list.length||!Array.isArray(record.role_list)||record.role_list.length!==2||Number(record.role_list[0].id)!==spec.left||Number(record.role_list[1].id)!==spec.right||!Array.isArray(record.hero_stat)||!record.hero_stat.some((h:any)=>h.id>0&&h.group===1)||!record.hero_stat.some((h:any)=>h.id>0&&h.group===2)||record.hero_stat.some((h:any)=>!integer(h.total_dmg,0,Number.MAX_SAFE_INTEGER))||!isDeepStrictEqual(record.warlords,{version:1,zone:r.zone,rosterHash,spec,winner,profiles:[a.profile,b.profile]}))fail();
 for(const [i,e]of [a,b].entries()){
  const role=record.role_list[i];if(role.zone_id!==r.zone||role.name!==e.row.name||role.halo_id!==e.halo||!Array.isArray(role.hero_list)||role.hero_list.length!==Object.keys(e.positions).length)fail();
  for(const h of role.hero_list)if(!e.profile.pos_list.some((pos:any)=>pos.pos===h.pos)||!e.profile.hero_list.some((original:any)=>original.id===e.positions[h.pos]&&original.base_id===h.base_id))fail();
 }
}
