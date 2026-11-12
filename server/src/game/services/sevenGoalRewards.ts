import type {GameContext} from '../types.ts';
import {assertEconomicState,assertEconomicRewardState} from './welfareValidation.ts';
import {grantByDesc,costByDesc,type Descriptor} from './rewards.ts';

/** Checked complete catalog descriptors. Payment, awards and receipt share the caller's transaction. */
export function grantSevenGoal(ctx:GameContext,rewards:Descriptor[],price=0) {
  const p=ctx.session.player!;assertEconomicState(ctx,['wallet','bag']);p.assertModuleSource('wallet');p.assertModuleSource('bag');
  const before={...p.read<{res:Record<string,number>}>('wallet')?.res};
  const quantities=new Map((p.read<{items:{id:number;num:number}[]}>('bag')?.items??[]).map(i=>[i.id,i.num]));
  if(price>0&&!costByDesc(p,[{type:'loss',label:'item',base_id:2,bind:1,num:price}]))throw Error('元宝不足');
  const got=grantByDesc(p,rewards);
  if(got.items.length+got.assets.length!==rewards.length)throw Error('七日目标奖励发放不完整');
  assertEconomicRewardState(ctx,before);
  for(const item of p.read<{items:{id:number;num:number}[]}>('bag')?.items??[])if(item.num!==quantities.get(item.id)&&
    (!Number.isSafeInteger(item.id)||item.id<1||item.id>0x7fffffff||!Number.isSafeInteger(item.num)||item.num<1||item.num>0x7fffffff))throw Error('七日目标奖励超出背包上限');
  return got;
}
