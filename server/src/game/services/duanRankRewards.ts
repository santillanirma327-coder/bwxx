import type {GameContext} from '../types.ts';
import {duanState,duanSave,type DuanSave} from './duanState.ts';
import {duanGains,duanInheritance} from './duanRules.ts';
import {grantDuanRewards} from './duanRewards.ts';

function initialLevel(s:DuanSave):number {
 if(s.initialLevel!==undefined)return s.initialLevel;
 // Earlier WIP saves lacked a start marker. Recover from the last observed season.
 const previous=s.archive.reduce((latest,row)=>!latest||row.season.id>latest.season.id?row:latest,undefined as DuanSave['archive'][number]|undefined);
 if(!previous&&s.season.id!==1)throw Error('首达初始段位来源缺失');
 let level=previous?.progress.level??1;
 for(let id=previous?.season.id??s.season.id;id<s.season.id&&level>1;id++)level=duanInheritance(level);
 if(level>s.progress.maxLevel||s.rewards.some((n,i)=>n!==level+i+1||n>s.progress.maxLevel))throw Error('首达段位领取记录异常');
 return level;
}
/** Client locates its next award using max(level_rewards)+1. Show inherited ranks as unavailable. */
export function duanRankRewardLevels(s:DuanSave):number[]{const level=initialLevel(s);return[...Array.from({length:level-1},(_,i)=>i+2),...s.rewards];}
export function claimDuanRankReward(ctx:GameContext){
 const s=duanState(ctx),level=ctx.data.level,data=ctx.world.deps.data,start=initialLevel(s),next=(s.rewards.at(-1)??start)+1;
 if(ctx.world.now()>=s.season.end)throw Error('赛季已结束');
 if(level!==next||next>s.progress.maxLevel||next>22)throw Error('未达到该段位或奖励已领取');
 const row=data.record<Record<string,unknown>>('kfdan_data','2',next),awards=duanGains(data,row?.new_first_award);
 if(!awards.length)throw Error('首达段位奖励配置异常');
 const got=grantDuanRewards(ctx,awards);s.initialLevel=start;s.rewards.push(next);duanSave(ctx,s);return got;
}
