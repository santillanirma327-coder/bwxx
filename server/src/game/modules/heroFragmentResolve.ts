import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {heroFragmentResolvePlan,HeroFragmentResolveError} from '../services/heroFragmentResolve.ts';
import {removeItemById,addEquipItem,notifyBagChange} from '../services/item.ts';
import {addByLabel} from '../services/wallet.ts';
import {pushGainPopup} from '../services/rewards.ts';
import {BagModule,StorageType} from './bag.ts';
import {pushRoleData} from './role.ts';
export class HeroFragmentResolveModule implements GameModule {
 readonly name='heroFragmentResolve';
 register(reg:ModuleRegistrar){reg.on(17058,ctx=>this.resolve(ctx));}
 private resolve(ctx:GameContext){
  const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);session.send=(cmd:number,payload:Record<string,unknown>)=>{const copy=structuredClone(payload);p.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
  try{p.commitMutation(()=>{
   const q=heroFragmentResolvePlan(ctx);if(!removeItemById(p,q.id,q.quantity))throw new HeroFragmentResolveError('武将碎片数量已改变');
   for(const row of q.items){if(row.mergeId!==undefined){const item=p.read<any>('bag').items.find((i:any)=>i.id===row.mergeId);if(!item)throw new HeroFragmentResolveError('分解材料奖励实例已改变');item.num+=row.num;p.markDirty('bag');notifyBagChange(p);}else{const item=addEquipItem(p,row.base_id,[],0,row.bind);item.num=row.num;}}
   for(const row of q.assets)if(!addByLabel(p,row.label,row.num))throw new HeroFragmentResolveError('武将碎片资源奖励无效');
   pushRoleData(ctx.session);ctx.session.send(17000,new BagModule().payload(p,StorageType.backpack));ctx.session.send(17058,{res:1,msg:''});pushGainPopup(ctx.session,q);
  });}catch(error){ctx.world.log.error('武将碎片分解失败 rid='+p.rid+': '+String(error));original.send(17058,{res:0,msg:error instanceof HeroFragmentResolveError?error.message:'武将碎片分解保存失败，请重试'});}
 }
}
