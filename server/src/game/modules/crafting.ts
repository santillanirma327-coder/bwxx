/** Original ordinary equipment/seal recipes and ordinary equipment auto-compose. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {manualCraftPlan,autoCraftPlan,CraftError} from '../services/ordinaryCrafting.ts';
import {removeItemById,addEquipItem} from '../services/item.ts';
import {costRes} from '../services/wallet.ts';
import {RES_ATTR} from '../services/attrs.ts';
import {pushGainPopup} from '../services/rewards.ts';
import {BagModule,StorageType} from './bag.ts';
import {pushRoleData} from './role.ts';
const replyType=(n:unknown)=>typeof n==='number'&&Number.isInteger(n)&&n>=-128&&n<=127?n:0;
export class CraftingModule implements GameModule {
 readonly name='crafting';
 register(reg:ModuleRegistrar){reg.on(17050,ctx=>this.mutate(ctx));reg.on(17052,ctx=>this.preview(ctx));reg.on(17053,ctx=>this.mutate(ctx));}
 private preview(ctx:GameContext){if(!ctx.session.player)return;try{const plan=autoCraftPlan(ctx),totals=new Map<number,number>();for(const g of plan.gains)totals.set(g.base_id,(totals.get(g.base_id)??0)+g.num);ctx.session.send(17052,{type:ctx.data.type,coin:plan.coin,list:[...totals].map(([base_id,num])=>({base_id,num}))});}
  catch(error){ctx.world.log.error('合成预览失败: '+String(error));ctx.session.send(17052,{type:replyType(ctx.data.type),coin:0,list:[]});}}
 private mutate(ctx:GameContext){const p=ctx.session.player;if(!p)return;const original=ctx.session,session=Object.create(original);session.send=(cmd:number,value:Record<string,unknown>)=>{const copy=structuredClone(value);p.afterCommit(()=>original.send(cmd,copy))};ctx={...ctx,session};
  try{p.commitMutation(()=>{const plan=ctx.cmd===17050?manualCraftPlan(ctx):autoCraftPlan(ctx);if(!plan.gains.length)throw new CraftError('没有可合成的装备');
   if(!costRes(p,RES_ATTR.coin,plan.coin))throw new CraftError('铜钱不足',1002017);for(const [id,num]of plan.consumed)if(!removeItemById(p,id,num))throw new CraftError('材料状态已改变');
   for(const g of plan.gains){const item=addEquipItem(p,g.base_id,[],0,g.bind);item.num=g.num;}pushRoleData(ctx.session);ctx.session.send(17000,new BagModule().payload(p,StorageType.backpack));
   if(ctx.cmd===17050){pushGainPopup({send:(cmd,value)=>ctx.session.send(cmd,{...value,notice_type:7})},{items:plan.gains});ctx.session.send(17050,{res:1,err_code:0});}
   else{ctx.session.send(17053,{res:1,msg:'',type:ctx.data.type});pushGainPopup(ctx.session,{items:plan.gains});}
  });}
  catch(error){ctx.world.log.error('合成保存失败 rid='+p.rid+': '+String(error));if(ctx.cmd===17050)original.send(17050,{res:0,err_code:error instanceof CraftError?error.code:2150031});else original.send(17053,{res:0,msg:error instanceof CraftError?error.message:'合成保存失败，请重试',type:replyType(ctx.data.type)});}
 }
}
