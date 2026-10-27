import type { GameContext,GameModule,ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import { Player } from '../player.ts';
import { buildLooks,computeFightCapacity } from './role.ts';
import { ourUnits,makeBattleRecord } from '../services/battle.ts';
import { getFormationFor } from './formation.ts';
import { grantByDesc,pushGainPopup } from '../services/rewards.ts';
import { costRes,getRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { getSwordSave,readSwordSeason,settleSwordSeason,writeSwordSeason,swordUnlocked,swordWindow,swordAward,swordValue,type SwordSeason } from '../services/swordState.ts';

export class SwordModule implements GameModule {
 readonly name='sword';
 register(reg:ModuleRegistrar):void{
  reg.on(NProto.S14211,ctx=>this.info(ctx));reg.on(NProto.S14212,ctx=>this.challenge(ctx));reg.on(NProto.S14213,ctx=>this.refresh(ctx));
  reg.on(NProto.S14215,ctx=>this.rank(ctx));reg.on(NProto.S14216,ctx=>this.top(ctx));reg.on(NProto.S14217,ctx=>this.logs(ctx));
  reg.on(NProto.S14218,ctx=>this.like(ctx));reg.on(NProto.S14220,ctx=>this.preview(ctx));reg.on(NProto.S14221,ctx=>this.buy(ctx));reg.on(NProto.S14222,ctx=>this.sweep(ctx));
  reg.on(NProto.S14224,ctx=>{const p=ctx.session.player;if(p){p.set('swordRead',true);p.flush(true);}});
 }
 private season(ctx:GameContext){return settleSwordSeason(ctx.world);}
 private allowed(ctx:GameContext){return !!ctx.session.player&&ctx.session.player.lev>=10&&swordUnlocked(ctx.world);}
 private active(ctx:GameContext,s: SwordSeason|undefined){const now=ctx.world.now();return this.allowed(ctx)&&!!s&&!s.settled&&now>=s.start&&now<s.end&&s.ranks.includes(ctx.session.player!.rid);}
 private person(ctx:GameContext,rid:number){const row=ctx.world.deps.repo.getRole(rid);return row?ctx.world.getOnline(rid)?.player??new Player(ctx.world.deps.repo,row,()=>ctx.world.now()):undefined;}
 private row(ctx:GameContext,s:SwordSeason,rid:number,index:number){const p=this.person(ctx,rid);if(!p)return undefined;return{index:rid,rank:index+1,is_robot:0,id:rid,name:p.name,lev:p.lev,zone_id:p.row.zone_id,fc:Math.min(0xffffffff,computeFightCapacity(p,ctx.world.deps.data)),guild_name:p.row.guild_name,looks:buildLooks(p)};}
 private rows(ctx:GameContext,s:SwordSeason|undefined){return s?s.ranks.map((rid,i)=>this.row(ctx,s,rid,i)).filter((r):r is NonNullable<typeof r>=>!!r):[];}
 private opponents(ctx:GameContext,s:SwordSeason|undefined){if(!s||!this.active(ctx,s))return[];const rank=s.ranks.indexOf(ctx.session.player!.rid);return this.rows(ctx,s).filter(r=>r.id!==ctx.session.player!.rid).sort((a,b)=>Math.abs(a.rank-rank-1)-Math.abs(b.rank-rank-1)||a.rank-b.rank).slice(0,5).sort((a,b)=>a.rank-b.rank);}
 private info(ctx:GameContext):void{const p=ctx.session.player;if(!p)return;const s=this.season(ctx),save=getSwordSave(p,ctx.world.now()),window=swordWindow(ctx.world.now());
  ctx.session.send(NProto.R14211,{my_rank_lev:s?s.ranks.indexOf(p.rid)+1:0,can_challenge:this.active(ctx,s)?1:0,remain_count:Math.max(0,Number(swordValue(ctx.world,'kf_arena_free_count'))+save.bought-save.used),remain_buy_count:Math.max(0,Number(swordValue(ctx.world,'kf_arena_buy_count'))-save.bought),next_time:ctx.world.now()<window.end?window.start:window.next,end_time:ctx.world.now()<window.end?window.end:window.next+47*3600});
  ctx.session.send(NProto.R14214,{enemy_list:this.opponents(ctx,s)});
 }
 private rank(ctx:GameContext):void{const p=ctx.session.player;if(!p)return;const s=this.season(ctx),rank=s?s.ranks.indexOf(p.rid)+1:0;ctx.session.send(NProto.R14215,{my_rank:rank,my_fc:Math.min(2147483647,computeFightCapacity(p,ctx.world.deps.data)),my_name:p.name,my_lev:p.lev,my_max_rank:s?.best[p.rid]??0,my_guild_name:p.row.guild_name,my_looks:buildLooks(p),rank_list:this.allowed(ctx)?this.rows(ctx,s).slice(0,Number(swordValue(ctx.world,'kf_arena_show_rank_num'))):[]});}
 private top(ctx:GameContext):void{const p=ctx.session.player;if(!p)return;const s=this.season(ctx),save=getSwordSave(p,ctx.world.now());
  const rows=this.allowed(ctx)?this.rows(ctx,s).slice(0,3).map(r=>({...r,thumb_num:s?.thumbs[r.id]??0,is_thumb:save.liked.includes(`${s!.start}:${r.id}`)?1:0})):[];
  // Native SwdCtrl reads three slots whenever any rank exists; zero ID is its vacant-slot marker.
  if(rows.length)while(rows.length<3)rows.push({index:0,rank:rows.length+1,is_robot:0,id:0,name:'',lev:0,zone_id:0,fc:0,guild_name:'',looks:[],thumb_num:0,is_thumb:1});
  ctx.session.send(NProto.R14216,{top_rank_list:rows});}
 private refresh(ctx:GameContext):void{this.season(ctx);ctx.session.send(NProto.R14213,{res:this.allowed(ctx)?1:0,msg:this.allowed(ctx)?'':'功能未开放'});this.info(ctx);}
 private logs(ctx:GameContext):void{const p=ctx.session.player;if(!p)return;const s=this.season(ctx),type=Number(ctx.data.type);ctx.session.send(NProto.R14217,{type,my_list:(s?.logs??[]).filter((log:any)=>type===1?log.atk_id===p.rid||log.def_id===p.rid:Math.min(log.atk_rank,log.def_rank)<=100)});}
 private preview(ctx:GameContext):void{const rid=Number(ctx.data.id),s=this.season(ctx),p=this.person(ctx,rid);if(!p||!s?.ranks.includes(rid)||!this.allowed(ctx))return;const units=ourUnits(ctx,p,undefined,12);
  ctx.session.send(NProto.R14220,{rid,zone_id:p.row.zone_id,name:p.name,lev:p.lev,fc:Math.min(0xffffffff,computeFightCapacity(p,ctx.world.deps.data)),guild_name:p.row.guild_name,rank:s.ranks.indexOf(rid)+1,is_robot:0,hero_list:units.map(u=>({id:u.id,base_id:u.base_id,lev:u.lev,star:u.star,skin_id:u.skin_id??0,wake_lev:u.wake_lev??0,dragon_vein_status:u.dragon_vein_status??0})),pos_list:units.map(u=>({pos:u.pos,id:u.id})),ga_list:[],looks:buildLooks(p)});
 }
 private like(ctx:GameContext):void{const p=ctx.session.player;if(!p)return;const s=this.season(ctx),rank=Number(ctx.data.rank),id=Number(ctx.data.id),index=Number(ctx.data.index),save=getSwordSave(p,ctx.world.now()),token=`${s?.start}:${id}`;
  const fail=(msg:string)=>ctx.session.send(NProto.R14218,{res:0,msg,rank:Number.isSafeInteger(rank)?rank:0});
  if(!this.allowed(ctx)||!s||!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(rank)||rank<1||rank>3||s.ranks[rank-1]!==id||index!==id){fail('排名或目标已变化，请重新查询');return;}if(save.liked.includes(token)||save.liked.length>=3){fail('今天已经膜拜过该玩家或次数已用尽');return;}
  let got;try{got=p.commitMutation(()=>{save.liked.push(token);p.markDirty('sword');s.thumbs[id]=(s.thumbs[id]??0)+1;writeSwordSeason(ctx.world,s);return grantByDesc(p,swordAward(ctx.world,'kf_arena_worship_award'));});}catch(error){ctx.world.log.error(`剑门膜拜保存失败: ${String(error)}`);fail('保存失败，请重试');return;}ctx.session.send(NProto.R14218,{res:1,msg:'',rank});pushGainPopup(ctx.session,got);
 }
 private buy(ctx:GameContext):void{const p=ctx.session.player;if(!p)return;const s=this.season(ctx),save=getSwordSave(p,ctx.world.now()),n=save.bought+1;const price=ctx.world.deps.data.records<{min_count:number;max_count:number;gold:number}>('kf_arena_data','buy').find(r=>n>=r.min_count&&n<=r.max_count)?.gold;
  const fail=(msg:string)=>ctx.session.send(NProto.R14221,{res:0,msg});if(!this.active(ctx,s)||n>Number(swordValue(ctx.world,'kf_arena_buy_count'))||!Number.isSafeInteger(price)||Number(price)<=0||getRes(p,RES_ATTR.gold)<Number(price)){fail('未获得资格、购买次数不足或元宝不足');return;}
  try{p.commitMutation(()=>{if(!costRes(p,RES_ATTR.gold,Number(price)))throw Error('元宝不足');save.bought++;p.markDirty('sword');});}catch(error){ctx.world.log.error(`剑门次数购买失败: ${String(error)}`);fail('保存失败，请重试');return;}ctx.session.send(NProto.R14221,{res:1,msg:''});
 }
 private sweep(ctx:GameContext):void{const p=ctx.session.player;if(!p)return;const s=this.season(ctx),save=getSwordSave(p,ctx.world.now());const fail=(msg:string)=>ctx.session.send(NProto.R14222,{res:0,msg});
  if(!this.active(ctx,s)||save.used>=Number(swordValue(ctx.world,'kf_arena_free_count'))+save.bought){fail('未获得资格或挑战次数不足');return;}let got;
  try{got=p.commitMutation(()=>{save.used++;p.markDirty('sword');return grantByDesc(p,swordAward(ctx.world,'kf_arena_defeated_award'));});}catch(error){ctx.world.log.error(`剑门扫荡保存失败: ${String(error)}`);fail('保存失败，请重试');return;}ctx.session.send(NProto.R14222,{res:1,msg:''});pushGainPopup(ctx.session,got);this.info(ctx);
 }
 private challenge(ctx:GameContext):void{const p=ctx.session.player;if(!p)return;const s=this.season(ctx),save=getSwordSave(p,ctx.world.now()),rid=Number(ctx.data.id),index=Number(ctx.data.index);const fail=(msg:string)=>ctx.session.send(NProto.R14212,{res:0,msg});
  if(!this.active(ctx,s)||!s||save.used>=Number(swordValue(ctx.world,'kf_arena_free_count'))+save.bought){fail('未获得资格或挑战次数不足');return;}
  const foe=this.opponents(ctx,s).find(r=>r.id===rid&&r.index===index),other=foe&&this.person(ctx,rid);if(!foe||!other){fail('对手已变化，请重新查询');return;}
  const ours=ourUnits(ctx,p,undefined,1,getFormationFor(p,1)),theirs=ourUnits(ctx,other,undefined,12,getFormationFor(other,12)).map((u,i)=>({...u,id:90000+i}));
  if(!ours.length||!theirs.length||new Set(ours.map(u=>u.base_id)).size!==ours.length||new Set(theirs.map(u=>u.base_id)).size!==theirs.length){fail('出战或防守阵容为空或含同名武将');return;}
  const record=makeBattleRecord(ctx,p,{type:20,stageId:0,sceneId:101,ourUnits:ours,foeUnits:theirs,foePlayer:other,foeFormationSign:12,newbieProtection:false,maxRounds:Number(swordValue(ctx.world,'kf_arena_max_round'))});
  const win=record.result===1,old=s.ranks.indexOf(p.rid)+1,oldFoe=s.ranks.indexOf(rid)+1;
  if(win&&oldFoe<old){[s.ranks[old-1],s.ranks[oldFoe-1]]=[rid,p.rid];s.best[p.rid]=Math.min(s.best[p.rid]??old,oldFoe);}
  const rank=s.ranks.indexOf(p.rid)+1,foeRank=s.ranks.indexOf(rid)+1,awards=swordAward(ctx.world,win?'kf_arena_win_award':'kf_arena_defeated_award');
  const log:any={record_id:0,time:ctx.world.now(),atk_id:p.rid,atk_name:p.name,atk_rank:rank,atk_zone_id:p.row.zone_id,atk_looks:buildLooks(p),is_atk_win:win?1:0,def_id:rid,def_name:other.name,def_rank:foeRank,def_zone_id:other.row.zone_id,def_looks:buildLooks(other)};
  try{p.commitMutation(()=>{save.used++;p.markDirty('sword');grantByDesc(p,awards);log.record_id=ctx.world.deps.repo.insertBattleRecord(p.row.zone_id,p.rid,record as any);s.logs.unshift(log);s.logs.length=Math.min(s.logs.length,Number(swordValue(ctx.world,'kf_arena_video_num')));writeSwordSeason(ctx.world,s);});}catch(error){ctx.world.log.error(`剑门战斗保存失败: ${String(error)}`);fail('保存失败，请重试');return;}
  ctx.session.send(NProto.R14212,{res:1,msg:''});ctx.session.send(NProto.R14219,{s_role_id:p.rid,s_name:p.name,s_lev:String(p.lev),s_rank:rank,s_rank_change:old-rank,s_zone_id:p.row.zone_id,s_looks:buildLooks(p),t_role_id:rid,t_name:other.name,t_lev:other.lev,t_rank:foeRank,t_rank_change:oldFoe-foeRank,t_zone_id:other.row.zone_id,t_looks:buildLooks(other),award:awards.map(a=>({base_id:a.base_id,bind:a.bind,num:a.num}))});ctx.session.send(NProto.R14002,record as any);
  ctx.world.getOnline(rid)?.send(NProto.R14223,{red_type:1});
 }
}
