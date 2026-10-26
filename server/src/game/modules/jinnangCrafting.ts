/** Deterministic ordinary gold-silk synthesis. Special chance synthesis remains a separate protocol. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {jinnangCraftPlan,JinnangCraftError} from '../services/jinnangCrafting.ts';
import {removeItemById,addEquipItem} from '../services/item.ts';
import {costRes} from '../services/wallet.ts';
import {RES_ATTR} from '../services/attrs.ts';
import {pushGainPopup} from '../services/rewards.ts';
import {BagModule,StorageType} from './bag.ts';
import {pushRoleData} from './role.ts';
export class JinnangCraftingModule implements GameModule {
 readonly name='jinnangCrafting';
 register(reg:ModuleRegistrar){reg.on(17054,ctx=>this.combine(ctx));}
 private combine(ctx:GameContext){
  const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);
  session.send=(cmd:number,payload:Record<string,unknown>)=>{const copy=structuredClone(payload);p.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
  try{p.commitMutation(()=>{
   const q=jinnangCraftPlan(ctx);if(!costRes(p,RES_ATTR.coin,q.coin))throw new JinnangCraftError('铜钱不足');
   for(const [id,num]of q.consumed)if(!removeItemById(p,id,num))throw new JinnangCraftError('锦囊材料数量已改变');
   addEquipItem(p,q.target);pushRoleData(ctx.session);ctx.session.send(17000,new BagModule().payload(p,StorageType.backpack));
   pushGainPopup({send:(cmd,payload)=>ctx.session.send(cmd,{...payload,notice_type:7})},{items:[{base_id:q.target,num:1}]});
   ctx.session.send(17054,{res:1,msg:''});
  });}catch(error){ctx.world.log.error('锦囊合成失败 rid='+p.rid+': '+String(error));original.send(17054,{res:0,msg:error instanceof JinnangCraftError?error.message:'锦囊合成保存失败，请重试'});}
 }
}
