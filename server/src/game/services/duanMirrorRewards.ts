/** Earned first-reach rewards use the original mirror table, never ordinary new_first_award. */
import type {GameContext} from '../types.ts';
import {mirrorCompetition,mirrorPanel} from './duanMirrorCompetition.ts';
import {mirrorJournal} from './duanMirrorHistory.ts';
import {saveMirrorActivity} from './duanMirrorState.ts';
import {duanGains} from './duanRules.ts';
import {grantDuanRewards} from './duanRewards.ts';
import {pushGainPopup} from './rewards.ts';
export function claimMirrorRankReward(ctx:GameContext){
 return ctx.session.player!.commitMutation(()=>{
  const {save,team,competition:s}=mirrorCompetition(ctx),{s:earned}=mirrorJournal(ctx),level=ctx.data.level,next=(s.rewards.at(-1)??1)+1;
  if(level!==next||next>earned.progress.maxLevel||next>15)throw Error('未达到该段位或奖励已领取');
  const awards=duanGains(ctx.world.deps.data,ctx.world.deps.data.record<Record<string,unknown>>('act_kfdan_data','2',next)?.frist_award);
  if(!awards.length)throw Error('镜像首达段位奖励配置异常');
  const got=grantDuanRewards(ctx,awards);s.rewards.push(next);saveMirrorActivity(ctx,save,team);return got;
 });
}
export function routeMirrorRewards(ctx:GameContext):boolean {
 if(ctx.cmd!==14312||ctx.data.sys_type!==2)return false;if(!ctx.session.player)return true;
 let got:ReturnType<typeof claimMirrorRankReward>;
 try{got=claimMirrorRankReward(ctx);}catch(e){ctx.world.log.error('镜像首达奖励拒绝: '+String(e));ctx.reply(14312,{res:0,msg:e instanceof Error?e.message:'保存失败，请重试',sys_type:2});return true;}
 for(const action of [()=>ctx.reply(14312,{res:1,msg:'',sys_type:2}),()=>ctx.reply(14301,mirrorPanel(ctx)),()=>pushGainPopup(ctx.session,got)])try{action();}catch(e){ctx.world.log.error('镜像首达奖励已保存，通知失败: '+String(e));}
 return true;
}
