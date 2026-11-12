/** Mirror activity economy, independent from the ordinary 21-day season and war order. */
import type {GameContext} from '../types.ts';
import {mirrorActivity,saveMirrorActivity} from './duanMirrorState.ts';
import {mirrorConfig,assertMirrorProgress} from './duanMirrorRules.ts';
import {duanQuota,duanAdvList} from './duanRules.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {costRes} from './wallet.ts';
import {RES_ATTR} from './attrs.ts';
import {mirrorPanelRank} from './duanMirrorRanking.ts';
export function mirrorCompetition(ctx:GameContext,allowExpired=false){
 const activity=mirrorActivity(ctx,allowExpired),c=mirrorConfig(ctx.world.deps.data),now=ctx.world.now()>=activity.event.end||allowExpired&&ctx.world.now()<activity.team.observedAt?activity.team.observedAt:ctx.world.now();
 if(ctx.session.player!.lev<c.roleLevel||ctx.world.deps.config.worldLevel<c.worldLevel)throw Error('角色和世界等级不足');
 activity.team.competition??={quota:{day:duanQuota(undefined,now,c.free,c.buy).day,freeUsed:0,bought:0,paidUsed:0},progress:{level:1,maxLevel:1,exp:0,cache:0,point:c.basePoint,adv:[]},rewards:[]};
 const competition=activity.team.competition,q=duanQuota(competition.quota,now,c.free,c.buy);
 assertMirrorProgress(ctx.world.deps.data,competition.progress);
 competition.quota={day:q.day,freeUsed:q.freeUsed,bought:q.bought,paidUsed:q.paidUsed};
 return{...activity,competition,config:c,quota:q};
}
export function mirrorPanel(ctx:GameContext){
 const {event,competition:s,config:c,quota:q}=mirrorCompetition(ctx),p=s.progress;
 // One explicit event has one native season; no synthetic 21-day rollover or king stage.
 return{season_id:1,season_start_time:event.start,season_end_time:event.end,area_id:1,level:p.level,max_level:p.maxLevel,level_exp:p.exp,cache_exp:p.cache,point:p.point,adv_res_list:duanAdvList(p.adv),level_rewards:s.rewards.map(level=>({level})),rank:mirrorPanelRank(ctx),left_count:q.left,left_buy_count:q.leftBuy,match_status:s.match?1:0,is_skip:s.match?.skip??s.skip??0,free_count:c.free-q.freeUsed,today_buy_count:q.bought,sys_type:2,is_new:0};
}
export function buyMirrorChance(ctx:GameContext):void {
 const p=ctx.session.player!;p.commitMutation(()=>{
  const {save,team,competition:s,config:c}=mirrorCompetition(ctx);
  if(s.quota.bought>=c.buy)throw Error('今日购买次数已达上限');
  assertEconomicState(ctx,['wallet']);p.assertModuleSource('wallet');
  if(!costRes(p,RES_ATTR.gold,c.prices[s.quota.bought]))throw Error('元宝不足');
  s.quota.bought++;saveMirrorActivity(ctx,save,team);
 });
}
/** Only implemented shared commands route here; all other mirror gameplay remains closed/WIP. */
export function routeMirrorCompetition(ctx:GameContext):boolean {
 if(ctx.data.sys_type!==2||![14301,14313].includes(ctx.cmd))return false;
 if(!ctx.session.player)return true;
 if(ctx.cmd===14301){try{ctx.reply(14301,mirrorPanel(ctx));}catch(e){ctx.world.log.error(String(e));}return true;}
 try{buyMirrorChance(ctx);}catch(e){ctx.world.log.error(String(e));ctx.reply(14313,{res:0,msg:e instanceof Error?e.message:'保存失败，请重试',sys_type:2});return true;}
 // A notification failure must not turn a committed purchase into a reported rejection.
 for(const action of [()=>ctx.reply(14313,{res:1,msg:'',sys_type:2}),()=>ctx.reply(14301,mirrorPanel(ctx))])try{action();}catch(e){ctx.world.log.error('镜像购次已保存，通知失败: '+String(e));}
 return true;
}
