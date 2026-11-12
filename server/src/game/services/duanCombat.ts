/** Actual ranked simulation snapshots. Local policies below are reconstruction, not original-server formulas. */
import {isDeepStrictEqual} from 'node:util';
import type {GameContext} from '../types.ts';
import {Player} from '../player.ts';
import {duanState,type DuanSave} from './duanState.ts';
import {duanTeams} from './duanTeams.ts';
import {duanConfig,duanProgress,type DuanProgress,type DuanResult} from './duanRules.ts';
import {previewPlayer} from './previewPlayer.ts';
import {ourUnits,makeBattleRecord,type BattleRecord,type BattleUnit} from './battle.ts';
import {equippedArtifactsOf} from './artifactState.ts';
import {currentHalo} from './heroState.ts';
import {buildLooks} from '../modules/role.ts';
import {fightCapacity} from './fighting.ts';
import {duanCombatDigest,assertDuanCombatEnvelope,type DuanPrepared} from './duanCombatEvidence.ts';
import {prepareDuanSingleReward} from './duanSingleRewards.ts';import {assertDuanSingleBinding} from './duanSingleRewardEvidence.ts';
export type {DuanPrepared} from './duanCombatEvidence.ts';
interface Side {view:Player;teams:DuanSave['teams'];level:number;roleId:number;name:string;units:BattleUnit[][];brief:Record<string,any>}
const json=<T>(v:T):T=>JSON.parse(JSON.stringify(v,(_key,value)=>typeof value==='bigint'?value.toString():value));
const fail=():never=>{throw Error('段位赛待结算战报来源异常');};

export function duanKind(ctx:GameContext,s:DuanSave):1|2 {return ctx.world.now()>=s.season.king&&s.progress.maxLevel>=duanConfig(ctx.world.deps.data).kingLevel?2:1;}
export function duanMatchingPacket(ctx:GameContext,s:DuanSave){
 if(s.match){if(!s.match.prepared)fail();assertDuanCombat(s.match.prepared,ctx,s);return{type:s.match.kind,is_skip:s.match.skip,field_end_time:s.match.expires,role_list:s.match.prepared.roles,sys_type:1};}
 const kind=duanKind(ctx,s);return{type:kind,is_skip:s.skip??0,field_end_time:0,role_list:[side(ctx,ctx.session.player!,s,kind).brief],sys_type:1};
}
function teamFc(units:BattleUnit[]):number {
 const n=units.reduce((sum,u)=>sum+fightCapacity({...Object.fromEntries(u.combatAttrs??[]),11:u.hp_max,13:u.atk,29:u.def,30:u.spellDef}),0);
 if(!Number.isSafeInteger(n)||n<1||n>0xffffffff)throw Error('段位赛队伍战力超出协议范围');return n;
}
function side(ctx:GameContext,p:Player,s:DuanSave,kind:1|2,training=false):Side {
 const teams=duanTeams({...ctx,session:{...ctx.session,player:p}} as GameContext,s),view=previewPlayer(p),types=kind===2?[20,21]:[20];
 const units=types.map(type=>ourUnits(ctx,view,undefined,1,teams[type]));
 if(units.some((u,i)=>!u.length||u.length!==Object.keys(teams[types[i]]??{}).length))throw Error('请先完成段位赛出战队伍');
 const roleId=training?0:p.rid,name=training?'演武陪练':p.name,ga=equippedArtifactsOf(ctx.world.deps.data,view);
 const looks=buildLooks(view),figure=looks.find(row=>row.key===3)!;
 // Native gMatRoleInfo dereferences figure_data immediately, even for its ordinary unset(0) look.
 const data=ctx.world.deps.data;
 if(!data.record('figure_data','1',figure.val)){
  const models=data.records<{id:number;base_id:number}>('figure_data','1'),baseIds=units.flat().map(u=>u.base_id);
  const model=baseIds.map(id=>models.find(row=>row.base_id===id)).find(Boolean)??data.record<{id:number}>('figure_data','1',10101001);
  if(!model)throw Error('段位赛展示模型配置异常');figure.val=model.id;
 }
 const brief={role_id:roleId,name,lev:p.lev,fc:units.reduce((sum,u)=>sum+teamFc(u),0),zone_id:p.row.zone_id,level:s.progress.level,
  looks,ga_list:ga.map(g=>({base_id:g.base_id,lev:g.lev,star:g.star,change_status:g.change_lev})),
  embattle_list:units.map(u=>({fc:teamFc(u),hero_list:u.map(h=>({id:h.id,base_id:h.base_id,lev:h.lev,star:h.star,skin_id:h.skin_id,wake_lev:h.wake_lev,dragon_vein_status:h.dragon_vein_status??0})),pos_list:u.map(h=>({pos:h.pos,id:h.id}))}))};
 if(brief.fc>0xffffffff)throw Error('段位赛总战力超出协议范围');
 return{view,teams,level:s.progress.level,roleId,name,units,brief};
}
/** Asynchronous local roster matching; a real defender's saved progress is not settled by an attack. */
function opponent(ctx:GameContext,s:DuanSave,kind:1|2):Side {
 const p=ctx.session.player!,data=ctx.world.deps.data,c=duanConfig(data);
 const candidates=ctx.world.deps.repo.allRoles(p.row.zone_id).filter(row=>row.rid!==p.rid&&row.lev>=c.roleLevel);
 const valid:{p:Player;s:DuanSave}[]=[];
 for(const row of candidates){
  try{const target=ctx.world.getOnline?.(row.rid)?.player??new Player(ctx.world.deps.repo,row,()=>ctx.world.now()),other=duanState({...ctx,session:{...ctx.session,player:target}} as GameContext);if(duanKind(ctx,other)===kind)valid.push({p:target,s:other});}
  catch(error){ctx.world.log.error(`段位赛跳过异常对手 rid=${row.rid}: ${String(error)}`);}
 }
 valid.sort((a,b)=>Math.abs(a.s.progress.level-s.progress.level)-Math.abs(b.s.progress.level-s.progress.level)||a.p.rid-b.p.rid);
 for(const candidate of valid)try{return side(ctx,candidate.p,candidate.s,kind);}catch(error){ctx.world.log.error(`段位赛跳过不可战对手 rid=${candidate.p.rid}: ${String(error)}`);}
 // No fabricated human profiles: the named trainer fights a detached copy of the actual lineup.
 return side(ctx,p,s,kind,true);
}
/** Explicit local reward-free progression policy; combat reward dispatch is integrated separately. */
export function duanLocalResult(data:GameContext['world']['deps']['data'],old:DuanProgress,win:boolean,foeLevel:number,ownFc:number,foeFc:number):DuanResult {
 if(!Number.isSafeInteger(foeLevel)||foeLevel<1||foeLevel>22||!Number.isSafeInteger(ownFc)||ownFc<1||!Number.isSafeInteger(foeFc)||foeFc<1)fail();
 const bonus=Math.min(20,Math.max(0,(foeLevel-old.level)*2))+Math.min(20,Math.max(0,Math.floor(10*Math.log2(foeFc/ownFc))));
 return{win,experience:win?20+bonus:-3,points:win?12:-8,promotionLoss:Math.max(1,Math.ceil(duanConfig(data).ranks[old.level-1].need_exp/10))};
}
export function prepareDuanCombat(ctx:GameContext,s:DuanSave,nonce:number):DuanPrepared {
 if(!Number.isSafeInteger(nonce)||nonce<1)fail();const kind=duanKind(ctx,s),singleReward=prepareDuanSingleReward(ctx,s,nonce,kind),own=side(ctx,ctx.session.player!,s,kind),foe=opponent(ctx,s,kind),records:BattleRecord[]=[];
 for(const team of foe.brief.embattle_list){const mapping=new Map<number,number>();for(const [i,h]of team.hero_list.entries()){mapping.set(h.id,900001+i);h.id=900001+i;}for(const entry of team.pos_list)entry.id=mapping.get(entry.id);}
 let a=0,b=0,ownHp:Record<string,number>|undefined,foeHp:Record<string,number>|undefined;
 while(a<own.units.length&&b<foe.units.length){
  // The simulation mutates units. Rebuild each encounter from detached current-team snapshots.
  const ours=ourUnits(ctx,own.view,undefined,1,own.teams[a===0?20:21]),enemies=ourUnits(ctx,foe.view,undefined,1,foe.teams[b===0?20:21]).map((u,i)=>({...u,id:900001+i}));
  for(const u of enemies)if(foeHp?.[u.id]!==undefined)u.hp=foeHp[u.id];
  const foeView=previewPlayer(foe.view,{formation:{pos:foe.teams[b===0?20:21]}});
  const record=makeBattleRecord(ctx,own.view,{type:18,pvp:true,stageId:0,sceneId:101,newbieProtection:false,ourUnits:ours,positions:own.teams[a===0?20:21],ourHp:ownHp,
   ourHaloId:currentHalo(own.view,ctx.world.deps.data,own.teams[a===0?20:21])?.id??0,foeUnits:enemies,foePlayer:foeView,foeName:foe.name});
  record.start_time=ctx.world.now();record.role_list[0].name=own.name;record.role_list[1].id=foe.roleId;record.role_list[1].name=foe.name;record.role_list[1].type=foe.roleId?0:1;
  (record as any).duan={owner:own.roleId,nonce,season:s.season.id,kind,index:records.length+1,ourTeam:a+1,foeTeam:b+1};records.push(json(record));
  // Bind the actual per-encounter display to the immutable record hash, before either team changes.
  (records.at(-1) as any).duanProfiles=[own.brief,foe.brief].map((role,index)=>{const team=index===0?a:b;const {embattle_list,ga_list,...brief}=role;return{...brief,...embattle_list[team],teamFcs:embattle_list.map((t:any)=>t.fc),index:team+1};});
  if(record.result===1){b++;ownHp=record.our_hp_left;foeHp=undefined;}else{a++;foeHp=record.foe_hp_left;ownHp=undefined;}
 }
 for(const record of records)(record as any).singleReward=json(singleReward);
 const win=b===foe.units.length,payload:Omit<DuanPrepared,'digest'>={policy:1,owner:own.roleId,nonce,season:s.season.id,kind,opponentId:foe.roleId,opponentLevel:foe.level,ownFc:own.brief.fc,foeFc:foe.brief.fc,
  roles:json([own.brief,foe.brief]),records,singleReward:json(singleReward),old:structuredClone(s.progress),result:duanLocalResult(ctx.world.deps.data,s.progress,win,foe.level,own.brief.fc,foe.brief.fc)};
 return{...payload,digest:duanCombatDigest(payload)};
}
/** A cold match must retain the exact prepared battle, statistics and policy inputs. */
export function assertDuanCombat(prepared:DuanPrepared,ctx:GameContext,s:DuanSave):void {
 assertDuanCombatEnvelope(prepared);if(prepared.singleReward)assertDuanSingleBinding(prepared.singleReward,ctx.session.player!.rid,prepared.nonce,prepared.kind,s.season);
 if(prepared.owner!==ctx.session.player!.rid||prepared.season!==s.season.id||!isDeepStrictEqual(prepared.old,s.progress)||!isDeepStrictEqual(prepared.result,duanLocalResult(ctx.world.deps.data,prepared.old,prepared.result.win,prepared.opponentLevel,prepared.ownFc,prepared.foeFc)))fail();
 duanProgress(ctx.world.deps.data,s.progress,prepared.result);
}
