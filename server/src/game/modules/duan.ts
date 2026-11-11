/** Pending ranked implementation. Do not register globally until actual combat is accepted. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {NProto} from '../../protocol/consts.ts';
import {duanConfig,duanQuota,duanAdvList} from '../services/duanRules.ts';
import {duanState,duanSave} from '../services/duanState.ts';
import {duanTeams,duanTeamEdit,duanTeamList} from '../services/duanTeams.ts';
import {assertEconomicState} from '../services/welfareValidation.ts';
import {RES_ATTR} from '../services/attrs.ts';
import {costRes} from '../services/wallet.ts';
import {duanMatchingPacket} from '../services/duanCombat.ts';
import {startDuanMatch,cancelDuanMatch,skipDuanMatch,settleDuanMatch,duanPendingResult,duanResultPacket} from '../services/duanMatches.ts';
import {duanOrderNotice} from '../services/duanOrder.ts';
import {claimDuanRankReward,duanRankRewardLevels} from '../services/duanRankRewards.ts';
import {pushGainPopup} from '../services/rewards.ts';
import {duanHistoryList,duanHistoryDetail,duanHistoryStats} from '../services/duanHistory.ts';
import {duanPanelRank,duanLegendQuery} from '../services/duanRanking.ts';
import {routeMirrorCompetition} from '../services/duanMirrorCompetition.ts';
import {MirrorMatchController} from '../services/duanMirrorMatches.ts';
import {routeMirrorHistory} from '../services/duanMirrorHistory.ts';
import {routeMirrorRewards} from '../services/duanMirrorRewards.ts';
import {settleMirrorPersonalEvents} from '../services/duanMirrorSeason.ts';
import {observeMirrorCutoff} from '../services/duanMirrorClock.ts';import {mirrorOccurrence} from '../services/duanMirrorState.ts';

export type DuanScheduler=(action:()=>void,delay:number)=>(()=>void);
const schedule:DuanScheduler=(action,delay)=>{const handle=setTimeout(action,delay);handle.unref();return()=>clearTimeout(handle);};

export class DuanModule implements GameModule {
 readonly name='kfLol';
 private timers=new WeakMap<GameContext['world'],Map<number,()=>void>>();
 private schedule:DuanScheduler;
 private mirror:MirrorMatchController;
 constructor(scheduler:DuanScheduler=schedule){this.schedule=scheduler;this.mirror=new MirrorMatchController(scheduler);}
 register(target:ModuleRegistrar):void {
  const reg:ModuleRegistrar={on:(cmd,handler)=>target.on(cmd,ctx=>{
   if(ctx.session.player&&ctx.data.sys_type===2&&[14301,14302,14303,14304,14312,14313,14319].includes(cmd))try{observeMirrorCutoff(ctx.world,mirrorOccurrence(ctx));settleMirrorPersonalEvents(ctx);}catch(e){
    if([14301,14303].includes(cmd))ctx.world.log.error('镜像历史结算拒绝: '+String(e));
    else this.reject(ctx,e,{sys_type:2,...(cmd===14302?{type:0,is_skip:ctx.data.is_skip===1?1:0}:cmd===14304?{is_skip:ctx.data.is_skip===1?1:0}:{})});return;
   }
   if(!this.mirror.route(ctx)&&!routeMirrorCompetition(ctx)&&!routeMirrorHistory(ctx)&&!routeMirrorRewards(ctx))return handler(ctx);
  })};
  reg.on(NProto.S14301,ctx=>this.query(ctx,()=>{this.gate(ctx);this.sync(ctx);this.panel(ctx);}));
  reg.on(NProto.S14303,ctx=>this.query(ctx,()=>{this.gate(ctx);this.sync(ctx);ctx.reply(NProto.R14303,duanMatchingPacket(ctx,duanState(ctx)));}));
  reg.on(NProto.S14302,ctx=>this.match(ctx));
  reg.on(NProto.S14304,ctx=>this.matchChange(ctx,false));
  reg.on(NProto.S14319,ctx=>this.matchChange(ctx,true));
  reg.on(NProto.S14307,ctx=>this.query(ctx,()=>{this.gate(ctx);ctx.reply(NProto.R14307,duanHistoryList(ctx));}));
  reg.on(NProto.S14308,ctx=>this.query(ctx,()=>{this.gate(ctx);ctx.reply(NProto.R14308,duanHistoryDetail(ctx));}));
  reg.on(NProto.S14314,ctx=>this.query(ctx,()=>{this.gate(ctx);ctx.reply(NProto.R14314,duanHistoryStats(ctx));}));
  reg.on(NProto.S14315,ctx=>this.query(ctx,()=>{this.gate(ctx);ctx.reply(NProto.R14315,duanHistoryStats(ctx,ctx.data.season_id));}));
  reg.on(NProto.S14316,ctx=>this.query(ctx,()=>{this.gate(ctx,false);ctx.reply(NProto.R14316,duanLegendQuery(ctx,false));}));
  reg.on(NProto.S14317,ctx=>this.query(ctx,()=>{this.gate(ctx,false);ctx.reply(NProto.R14317,duanLegendQuery(ctx,true));}));
  reg.on(NProto.S14310,ctx=>this.query(ctx,()=>{this.gate(ctx,false);ctx.reply(NProto.R14310,{list:duanTeamList(duanTeams(ctx,duanState(ctx)))});}));
  reg.on(NProto.S14311,ctx=>this.mutate(ctx,()=>{this.gate(ctx,false);const s=duanState(ctx);s.teams=duanTeamEdit(ctx,s,ctx.data.list);duanSave(ctx,s);}));
  reg.on(NProto.S14312,ctx=>this.mutate(ctx,()=>{this.gate(ctx);const got=claimDuanRankReward(ctx);ctx.session.player!.afterCommit(()=>pushGainPopup(ctx.session,got));}));
  reg.on(NProto.S14313,ctx=>this.mutate(ctx,()=>{
   this.gate(ctx);const p=ctx.session.player!,s=duanState(ctx),c=duanConfig(ctx.world.deps.data);
   assertEconomicState(ctx,['wallet']);p.assertModuleSource('wallet');
   if(s.quota.bought>=c.buy)throw Error('今日购买次数已达上限');
   if(!costRes(p,RES_ATTR.gold,c.prices[s.quota.bought]))throw Error('元宝不足');
   s.quota.bought++;duanSave(ctx,s);
  }));
 }
 onEnter(ctx:GameContext):void {
  const own={...ctx,data:{sys_type:1}};
  this.query(own,()=>{this.gate(own);const completed=this.sync(own);this.panel(own);if(!completed){const packet=duanPendingResult(own);if(packet)own.reply(NProto.R14306,packet);}});
  try{settleMirrorPersonalEvents(ctx);}catch(e){ctx.world.log.error('镜像登录结算待重试: '+String(e));}this.mirror.onEnter(ctx);
 }
 private match(ctx:GameContext):void {
  if(!ctx.session.player)return;let s:ReturnType<typeof startDuanMatch>;
  try{this.gate(ctx);if(duanPendingResult(ctx))throw Error('请先查看上一场战斗');s=startDuanMatch(ctx);}
  catch(error){this.reject(ctx,error,{type:0,is_skip:ctx.data.is_skip===1?1:0,sys_type:ctx.data.sys_type===2?2:1});return;}
  this.notify(ctx,()=>{ctx.reply(NProto.R14302,{res:1,msg:'',type:s.match!.kind,is_skip:s.match!.skip,sys_type:1});this.panel(ctx);ctx.reply(NProto.R14309,{match_status:1,sys_type:1});ctx.reply(NProto.R14303,duanMatchingPacket(ctx,s));});this.notify(ctx,()=>this.arm(ctx));
 }
 private matchChange(ctx:GameContext,cancel:boolean):void {
  if(!ctx.session.player)return;
  try{this.gate(ctx);if(cancel)cancelDuanMatch(ctx);else skipDuanMatch(ctx);}
  catch(error){this.reject(ctx,error,{sys_type:ctx.data.sys_type===2?2:1,...(cancel?{}:{is_skip:ctx.data.is_skip===1?1:0})});return;}
  this.notify(ctx,()=>{ctx.reply(ctx.cmd,{res:1,msg:'',sys_type:1,...(cancel?{}:{is_skip:ctx.data.is_skip})});if(cancel){this.panel(ctx);ctx.reply(NProto.R14309,{match_status:0,sys_type:1});}});this.notify(ctx,()=>this.arm(ctx));
 }
 private sync(ctx:GameContext,nonce?:number):boolean {
  const completed=settleDuanMatch(ctx,nonce);
  if(completed)this.notify(ctx,()=>{this.panel(ctx);ctx.reply(NProto.R14309,{match_status:0,sys_type:1});ctx.reply(NProto.R14306,duanResultPacket(completed));});
  if(completed)this.notify(ctx,()=>{const {packet,red}=duanOrderNotice(ctx);ctx.reply(NProto.R19158,packet);if(red)ctx.reply(NProto.R19161,{});});
  this.arm(ctx);return !!completed;
 }
 private arm(ctx:GameContext):void {
  const world=ctx.world,rid=ctx.session.player!.rid;let timers=this.timers.get(world);if(!timers){timers=new Map();this.timers.set(world,timers);}timers.get(rid)?.();timers.delete(rid);
  const s=duanState(ctx),m=s.match;if(!m)return;const nonce=m.nonce;
  timers.set(rid,this.schedule(()=>{
   timers!.delete(rid);const live=world.getOnline?.(rid);if(!live?.player)return;
   const next:GameContext={world,session:live,cmd:NProto.S14301,data:{sys_type:1},reply:(cmd,data)=>live.send(cmd,data)};
   try{this.sync(next,nonce);}catch(error){world.log.error(`段位赛自动结算失败，保留待结算: ${String(error)}`);this.notify(next,()=>this.arm(next));}
  },Math.max(1000,Math.min(60000,(m.expires-world.now())*1000))));
 }
 private notify(ctx:GameContext,action:()=>void):void {try{action();}catch(error){ctx.world.log.error(`段位赛已保存，通知失败: ${String(error)}`);}}
 private reject(ctx:GameContext,error:unknown,extra:Record<string,unknown>):void {ctx.world.log.error(`段位赛操作拒绝: ${String(error)}`);ctx.reply(ctx.cmd,{res:0,msg:error instanceof Error?error.message:'保存失败，请重试',...extra});}
 private gate(ctx:GameContext,mode=true):void {
  if(mode&&ctx.data.sys_type!==1)throw Error('该段位赛模式尚未开放');
  const p=ctx.session.player!,c=duanConfig(ctx.world.deps.data);
  if(!Number.isSafeInteger(p.lev)||p.lev<c.roleLevel||!Number.isSafeInteger(ctx.world.deps.config.worldLevel)||ctx.world.deps.config.worldLevel<c.worldLevel)throw Error('角色和世界等级达到100级开放段位赛');
 }
 private panel(ctx:GameContext):void {
  this.gate(ctx);const s=duanState(ctx),p=s.progress,c=duanConfig(ctx.world.deps.data),q=duanQuota(s.quota,ctx.world.now(),c.free,c.buy);
  ctx.reply(NProto.R14301,{season_id:s.season.id,season_start_time:s.season.start,season_end_time:s.season.end,area_id:1,level:p.level,max_level:p.maxLevel,level_exp:p.exp,cache_exp:p.cache,point:p.point,adv_res_list:duanAdvList(p.adv),level_rewards:duanRankRewardLevels(s).map(level=>({level})),rank:duanPanelRank(ctx.world,ctx.session.player!.rid),left_count:q.left,left_buy_count:q.leftBuy,match_status:s.match?1:0,is_skip:s.match?.skip??s.skip??0,free_count:c.free-q.freeUsed,today_buy_count:q.bought,sys_type:1,is_new:1});
 }
 private query(ctx:GameContext,action:()=>void):void {
  if(!ctx.session.player)return;
  try{action();}catch(error){ctx.world.log.error(`段位赛查询拒绝: ${String(error)}`);}
 }
 private mutate(ctx:GameContext,action:()=>void):void {
  const p=ctx.session.player;if(!p)return;
  const extra=[NProto.S14312,NProto.S14313].includes(ctx.cmd)?{sys_type:ctx.data.sys_type===2?2:1}:{};
  try{p.commitMutation(action);}catch(error){ctx.world.log.error(`段位赛操作拒绝: ${String(error)}`);ctx.reply(ctx.cmd,{res:0,msg:error instanceof Error?error.message:'保存失败，请重试',...extra});return;}
  ctx.reply(ctx.cmd,{res:1,msg:'',...extra});
 }
}
