/** Pending ranked implementation. Do not register globally until actual combat is accepted. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {NProto} from '../../protocol/consts.ts';
import {duanConfig,duanQuota} from '../services/duanRules.ts';
import {duanState,duanSave} from '../services/duanState.ts';
import {duanTeams,duanTeamEdit,duanTeamList} from '../services/duanTeams.ts';
import {assertEconomicState} from '../services/welfareValidation.ts';
import {RES_ATTR} from '../services/attrs.ts';
import {costRes} from '../services/wallet.ts';

export class DuanModule implements GameModule {
 readonly name='kfLol';
 register(reg:ModuleRegistrar):void {
  reg.on(NProto.S14301,ctx=>this.query(ctx,()=>this.panel(ctx)));
  reg.on(NProto.S14310,ctx=>this.query(ctx,()=>{this.gate(ctx,false);ctx.reply(NProto.R14310,{list:duanTeamList(duanTeams(ctx,duanState(ctx)))});}));
  reg.on(NProto.S14311,ctx=>this.mutate(ctx,()=>{this.gate(ctx,false);const s=duanState(ctx);s.teams=duanTeamEdit(ctx,s,ctx.data.list);duanSave(ctx,s);}));
  reg.on(NProto.S14313,ctx=>this.mutate(ctx,()=>{
   this.gate(ctx);const p=ctx.session.player!,s=duanState(ctx),c=duanConfig(ctx.world.deps.data);
   assertEconomicState(ctx,['wallet']);p.assertModuleSource('wallet');
   if(s.quota.bought>=c.buy)throw Error('今日购买次数已达上限');
   if(!costRes(p,RES_ATTR.gold,c.prices[s.quota.bought]))throw Error('元宝不足');
   s.quota.bought++;duanSave(ctx,s);
  }));
 }
 private gate(ctx:GameContext,mode=true):void {
  if(mode&&ctx.data.sys_type!==1)throw Error('该段位赛模式尚未开放');
  const p=ctx.session.player!,c=duanConfig(ctx.world.deps.data);
  if(!Number.isSafeInteger(p.lev)||p.lev<c.roleLevel||!Number.isSafeInteger(ctx.world.deps.config.worldLevel)||ctx.world.deps.config.worldLevel<c.worldLevel)throw Error('角色和世界等级达到100级开放段位赛');
 }
 private panel(ctx:GameContext):void {
  this.gate(ctx);const s=duanState(ctx),p=s.progress,c=duanConfig(ctx.world.deps.data),q=duanQuota(s.quota,ctx.world.now(),c.free,c.buy);
  ctx.reply(NProto.R14301,{season_id:s.season.id,season_start_time:s.season.start,season_end_time:s.season.end,area_id:1,level:p.level,max_level:p.maxLevel,level_exp:p.exp,cache_exp:p.cache,point:p.point,adv_res_list:p.adv.map(res=>({res})),level_rewards:s.rewards.map(level=>({level})),rank:0,left_count:q.left,left_buy_count:q.leftBuy,match_status:s.match?1:0,is_skip:s.match?.skip??0,free_count:c.free-q.freeUsed,today_buy_count:q.bought,sys_type:1,is_new:1});
 }
 private query(ctx:GameContext,action:()=>void):void {
  if(!ctx.session.player)return;
  try{action();}catch(error){ctx.world.log.error(`段位赛查询拒绝: ${String(error)}`);}
 }
 private mutate(ctx:GameContext,action:()=>void):void {
  const p=ctx.session.player;if(!p)return;
  const extra=ctx.cmd===NProto.S14313?{sys_type:ctx.data.sys_type===2?2:1}:{};
  try{p.commitMutation(action);}catch(error){ctx.world.log.error(`段位赛操作拒绝: ${String(error)}`);ctx.reply(ctx.cmd,{res:0,msg:error instanceof Error?error.message:'保存失败，请重试',...extra});return;}
  ctx.reply(ctx.cmd,{res:1,msg:'',...extra});
 }
}
