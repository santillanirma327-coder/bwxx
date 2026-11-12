/** Local single-team mirror matchmaking policy; original combat deltas are not evidenced. */
import {isDeepStrictEqual} from 'node:util';
import type {GameContext} from '../types.ts';import {Player} from '../player.ts';
import {mirrorCombatTeam} from './duanMirrorTeams.ts';
import {mirrorCompetition} from './duanMirrorCompetition.ts';
import {mirrorSource} from './duanMirrorState.ts';
import {mirrorConfig,mirrorProgress} from './duanMirrorRules.ts';
import type {DuanProgress,DuanResult} from './duanRules.ts';
import {duanCombatDigest} from './duanCombatEvidence.ts';
import {assertMirrorCombatEnvelope,type MirrorPrepared} from './duanMirrorEvidence.ts';
import {prepareMirrorSingleReward} from './duanMirrorSingleRewards.ts';import {mirrorRewardIndex} from './duanMirrorSingleRewardEvidence.ts';
import {equippedArtifactsOf} from './artifactState.ts';import {buildLooks} from '../modules/role.ts';
import {fightCapacity} from './fighting.ts';import {makeBattleRecord} from './battle.ts';
import {previewPlayer} from './previewPlayer.ts';
const json=<T>(v:T):T=>JSON.parse(JSON.stringify(v,(_key,value)=>typeof value==='bigint'?value.toString():value));
function side(ctx:GameContext,training=false){
 const p=ctx.session.player!,{competition}=mirrorCompetition(ctx),team=mirrorCombatTeam(ctx),units=team.units;
 if(!units.length||units.length!==Object.keys(team.team.positions!).length)throw Error('请先完成镜像段位赛出战队伍');
 const fc=units.reduce((sum,u)=>sum+fightCapacity(Object.fromEntries(u.combatAttrs??[])),0);
 if(!Number.isSafeInteger(fc)||fc<1||fc>0xffffffff)throw Error('镜像队伍战力超出协议范围');
 const data=ctx.world.deps.data,looks=buildLooks(team.view),figure=looks.find(r=>r.key===3)!;
 if(!data.record('figure_data','1',figure.val)){
  const models=data.records<{id:number;base_id:number}>('figure_data','1'),model=units.map(u=>models.find(m=>m.base_id===u.base_id)).find(Boolean)??data.record<{id:number}>('figure_data','1',10101001);
  if(!model)throw Error('镜像展示模型配置异常');figure.val=model.id;
 }
 const roleId=training?0:p.rid,name=training?'镜像演武陪练':p.name;
 const brief={role_id:roleId,name,lev:p.lev,fc,zone_id:p.row.zone_id,level:competition.progress.level,looks,
  ga_list:equippedArtifactsOf(data,team.view).map(g=>({base_id:g.base_id,lev:g.lev,star:g.star,change_status:g.change_lev})),
  embattle_list:[{fc,hero_list:units.map(h=>({id:h.id,base_id:h.base_id,lev:h.lev,star:h.star,skin_id:h.skin_id,wake_lev:h.wake_lev,dragon_vein_status:h.dragon_vein_status??0})),pos_list:units.map(h=>({pos:h.pos,id:h.id}))}]};
 return{...team,brief,roleId,name};
}
function opponent(ctx:GameContext){
 const p=ctx.session.player!,{event,competition:s}=mirrorCompetition(ctx),c=mirrorConfig(ctx.world.deps.data),candidates:{ctx:GameContext;level:number;rid:number}[]=[];
 for(const row of ctx.world.deps.repo.allRoles(p.row.zone_id))if(row.rid!==p.rid&&row.lev>=c.roleLevel){
  try{const player=ctx.world.getOnline?.(row.rid)?.player??new Player(ctx.world.deps.repo,row,()=>ctx.world.now()),other={...ctx,session:{...ctx.session,player}} as GameContext;
   if(!mirrorSource(other)?.events[event.id])continue;
   candidates.push({ctx:other,level:mirrorCompetition(other).competition.progress.level,rid:row.rid});
  }catch(e){ctx.world.log.error('镜像跳过异常对手: '+String(e));}
 }
 candidates.sort((a,b)=>Math.abs(a.level-s.progress.level)-Math.abs(b.level-s.progress.level)||a.rid-b.rid);
 for(const candidate of candidates)try{return side(candidate.ctx);}catch(e){ctx.world.log.error('镜像跳过不可战对手: '+String(e));}
 // Empty local population uses an explicitly named detached trainer, never a fabricated person.
 return side(ctx,true);
}
export function mirrorLocalResult(ctx:GameContext,old:DuanProgress,win:boolean,foeLevel:number,ownFc:number,foeFc:number):DuanResult {
 if(!Number.isSafeInteger(foeLevel)||foeLevel<1||foeLevel>15||!Number.isSafeInteger(ownFc)||ownFc<1||!Number.isSafeInteger(foeFc)||foeFc<1)throw Error('镜像战斗来源异常');
 const bonus=Math.min(20,Math.max(0,(foeLevel-old.level)*2))+Math.min(20,Math.max(0,Math.floor(10*Math.log2(foeFc/ownFc))));
 return{win,experience:win?20+bonus:-3,points:win?12:-8,promotionLoss:Math.min(32767,Math.max(1,Math.ceil(mirrorConfig(ctx.world.deps.data).ranks[old.level-1].need_exp/10)))};
}
export function prepareMirrorCombat(ctx:GameContext,nonce:number):MirrorPrepared {
 const {event,competition:s}=mirrorCompetition(ctx),own=side(ctx),foe=opponent(ctx);
 const used=new Set(own.units.map(h=>h.id));let id=900001;
 for(const [i,h]of foe.units.entries()){while(used.has(id))id++;used.add(id);h.id=id;foe.brief.embattle_list[0].hero_list[i].id=id;foe.brief.embattle_list[0].pos_list[i].id=id;id++;}
 const record=makeBattleRecord(ctx,own.view,{type:18,pvp:true,stageId:0,sceneId:101,newbieProtection:false,ourUnits:own.units,positions:own.team.positions,ourHaloId:own.halo,foeUnits:foe.units,foePlayer:previewPlayer(foe.view,{formation:{pos:foe.positions}}),foeName:foe.name});
 record.start_time=ctx.world.now();record.role_list[0].name=own.name;record.role_list[1].id=foe.roleId;record.role_list[1].name=foe.name;record.role_list[1].type=foe.roleId?0:1;record.role_list[1].halo_id=foe.halo;
 const r=record as any;r.duan={owner:own.roleId,nonce,season:1,kind:1,index:1,ourTeam:1,foeTeam:1};r.mirror={event:event.id,start:event.start,end:event.end};
 r.duanProfiles=[own.brief,foe.brief].map(role=>{const {embattle_list,ga_list,...brief}=role;return{...brief,...embattle_list[0],teamFcs:[embattle_list[0].fc],index:1};});
 const result=mirrorLocalResult(ctx,s.progress,record.result===1,foe.brief.level,own.brief.fc,foe.brief.fc);r.mirrorReward=prepareMirrorSingleReward(ctx,event,nonce,result.win,s.progress.level,mirrorProgress(ctx.world.deps.data,s.progress,result).level);
 const payload:Omit<MirrorPrepared,'digest'>={policy:1,owner:own.roleId,nonce,season:1,kind:1,event:event.id,start:event.start,end:event.end,opponentId:foe.roleId,opponentLevel:foe.brief.level,ownFc:own.brief.fc,foeFc:foe.brief.fc,roles:json([own.brief,foe.brief]),records:[json(record)],old:structuredClone(s.progress),result,mirrorReward:json(r.mirrorReward)};
 return{...payload,digest:duanCombatDigest(payload)};
}
export function assertMirrorCombat(ctx:GameContext,p:MirrorPrepared):void {
 assertMirrorCombatEnvelope(p);const {event,competition:s}=mirrorCompetition(ctx,true);
 if(p.owner!==ctx.session.player!.rid||p.event!==event.id||p.start!==event.start||p.end!==event.end||!isDeepStrictEqual(p.old,s.progress)||!isDeepStrictEqual(p.result,mirrorLocalResult(ctx,p.old,p.result.win,p.opponentLevel,p.ownFc,p.foeFc)))throw Error('镜像待结算战报来源异常');
 const next=mirrorProgress(ctx.world.deps.data,s.progress,p.result);if(p.mirrorReward&&p.mirrorReward.index!==mirrorRewardIndex(p.result.win,p.old.level,next.level))throw Error('镜像单场奖励档位异常');
}
export function mirrorMatchingPacket(ctx:GameContext){
 const {competition:s}=mirrorCompetition(ctx);if(s.match){assertMirrorCombat(ctx,s.match.prepared);return{type:1,is_skip:s.match.skip,field_end_time:s.match.expires,role_list:s.match.prepared.roles,sys_type:2};}
 return{type:1,is_skip:s.skip??0,field_end_time:0,role_list:[side(ctx).brief],sys_type:2};
}
