/** Actual S17056 grants fresh independent horse instances, never a merged equipment stack. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {horseFragmentPlan,HorseFragmentError} from '../services/horseFragment.ts';
import {removeItemById} from '../services/item.ts';
import {pushGainPopup} from '../services/rewards.ts';
import {grantHorse} from './horse.ts';
import {BagModule,StorageType} from './bag.ts';
import {pushRoleData} from './role.ts';
export class HorseFragmentModule implements GameModule {
 readonly name='horseFragment';
 register(reg:ModuleRegistrar){reg.on(17056,ctx=>this.combine(ctx));}
 private combine(ctx:GameContext){
  const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);
  session.send=(cmd:number,payload:Record<string,unknown>)=>{const copy=structuredClone(payload);p.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
  try{p.commitMutation(()=>{
   const q=horseFragmentPlan(ctx);for(const [id,num]of q.consumed)if(!removeItemById(p,id,num))throw new HorseFragmentError('碎片数量已改变');
   for(let n=0;n<q.num;n++)grantHorse(p,q.horseId);
   pushRoleData(ctx.session);ctx.session.send(17000,new BagModule().payload(p,StorageType.backpack));
   ctx.session.send(17056,{res:1,msg:''});pushGainPopup(ctx.session,{items:[{base_id:q.horseId,num:q.num}]});
  });}catch(error){ctx.world.log.error('战马碎片合成失败 rid='+p.rid+': '+String(error));original.send(17056,{res:0,msg:error instanceof HorseFragmentError?error.message:'战马合成保存失败，请重试'});}
 }
}
