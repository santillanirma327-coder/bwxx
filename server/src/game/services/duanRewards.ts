/** Ranked reward writes share real economic sources and native wire limits. Caller owns the transaction. */
import type {GameContext} from '../types.ts';
import {assertEconomicState,assertEconomicRewardState} from './welfareValidation.ts';
import {grantByDesc,type Descriptor} from './rewards.ts';
export function grantDuanRewards(ctx:GameContext,rewards:Descriptor[]){
 const p=ctx.session.player!;assertEconomicState(ctx,['wallet','bag']);p.assertModuleSource('wallet');p.assertModuleSource('bag');
 const before={...p.read<{res:Record<string,number>}>('wallet')?.res},quantities=new Map((p.read<{items:{id:number;num:number}[]}>('bag')?.items??[]).map(i=>[i.id,i.num]));
 const got=grantByDesc(p,rewards);assertEconomicRewardState(ctx,before);
 for(const item of p.read<{items:{id:number;num:number}[]}>('bag')?.items??[])if(item.num!==quantities.get(item.id)&&(!Number.isSafeInteger(item.id)||item.id<1||item.id>0x7fffffff||!Number.isSafeInteger(item.num)||item.num<1||item.num>0x7fffffff))throw Error('段位赛奖励超出背包数量或实例上限');
 return got;
}
