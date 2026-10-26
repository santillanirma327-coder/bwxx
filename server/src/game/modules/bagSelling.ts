/** Backpack items only; hero dismissal has a different inventory and is not silently reused. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {bagSalePlan,BagSaleError} from '../services/bagSelling.ts';
import {removeItemById} from '../services/item.ts';
import {addByLabel} from '../services/wallet.ts';
import {BagModule,StorageType} from './bag.ts';
import {pushRoleData} from './role.ts';
export class BagSellingModule implements GameModule {
 readonly name='bagSelling';
 register(reg:ModuleRegistrar){reg.on(17017,ctx=>this.sell(ctx));}
 private sell(ctx:GameContext){
  const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);
  session.send=(cmd:number,payload:Record<string,unknown>)=>{const copy=structuredClone(payload);p.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
  try{p.commitMutation(()=>{
   const q=bagSalePlan(ctx);for(const row of q.sold)if(!removeItemById(p,row.id,row.quantity))throw new BagSaleError('物品数量已改变');
   for(const [label,amount]of q.resources)if(!addByLabel(p,label,amount))throw new BagSaleError('出售收益未支持');
   pushRoleData(ctx.session);ctx.session.send(17000,new BagModule().payload(p,StorageType.backpack));
   ctx.session.send(17017,{type:2,gold:q.gold,id:q.sold});
  });}catch(error){ctx.world.log.error('背包出售失败 rid='+p.rid+': '+String(error));original.send(17099,{code:error instanceof BagSaleError?error.code:2150031});}
 }
}
