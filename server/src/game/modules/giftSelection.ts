/** Native bag choice boxes: the requested selection is an item ID, never a client-supplied award. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {addEquipItem,removeItemById} from '../services/item.ts';
import {addByLabel} from '../services/wallet.ts';
import {labelToAttr,resourceLabelOfItem} from '../services/attrs.ts';
import {pushGainPopup,splitRewardQuantity} from '../services/rewards.ts';
import {ErrorCode} from '../../core/errorCode.ts';
import {BagModule,StorageType} from './bag.ts';
import {pushRoleData} from './role.ts';
import {assertEconomicState,assertEconomicRewardState} from '../services/welfareValidation.ts';
class GiftError extends Error {
 code:number;
 constructor(message:string,code:number=ErrorCode.BAD_PARAM){super(message);this.code=code;}
}
function integer(value:unknown,min=1,max=0x7fffffff):number {
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw new GiftError('自选礼包参数无效');
 return value;
}
function plan(ctx:GameContext){
 const p=ctx.session.player!,id=integer(ctx.data.id),selected=integer(ctx.data.select_id),times=integer(ctx.data.num,1,32767);
 const bag=p.read<any>('bag');
 if(!bag||!Array.isArray(bag.items))throw new GiftError('物品不存在',ErrorCode.ITEM_MISSING);
 const next=integer(bag.next_id),ids=new Set<number>();let maximum=0;
 for(const item of bag.items){
  const itemId=integer(item.id);integer(item.base_id);integer(item.num);integer(item.bind,0,1);
  if(ids.has(itemId))throw new GiftError('背包实例重复');ids.add(itemId);maximum=Math.max(maximum,itemId);
 }
 if(next<=maximum)throw new GiftError('背包实例序号无效');
 const item=bag.items.find((item:any)=>item.id===id);
 if(!item)throw new GiftError('物品不存在',ErrorCode.ITEM_MISSING);
 if(times>item.num)throw new GiftError('物品数量不足',ErrorCode.ITEM_SHORT);
 const cfg=ctx.world.deps.data.record<any>('item_data','get_data',item.base_id);
 if(cfg?.group!==2||![3,4].includes(cfg.type)||cfg.use_type!==1||!cfg.select_items||typeof cfg.select_items!=='object'||Array.isArray(cfg.select_items))throw new GiftError('该道具不是自选礼包');
 // All original boxes have no additional condition. Fail closed if later data adds an unsupported restriction.
 if(cfg.condition!==''&&cfg.condition!==undefined)throw new GiftError('礼包使用条件尚未支持');
 const options=Object.values<any>(cfg.select_items),seen=new Set<number>();let pick:any;
 for(const option of options){
  const bid=integer(option?.item_id);integer(option?.num);integer(option?.bind,0,1);
  if(seen.has(bid)||bid===item.base_id||!ctx.world.deps.data.record('item_data','get_data',bid))throw new GiftError('礼包选项配置无效');
  seen.add(bid);if(bid===selected)pick=option;
 }
 if(!pick)throw new GiftError('请选择本礼包包含的奖励');
 const label=resourceLabelOfItem(selected);
 // A resource total is not a physical stack quantity. The owning transaction
 // still enforces the final wallet limit; only real item counts stay int32.
 const amount=integer(pick.num*times,1,label==='exp'?Number.MAX_SAFE_INTEGER:label?0xffffffff:0x7fffffff);
 if(label){
  const attr=labelToAttr(label);if(attr===undefined)throw new GiftError('礼包资源未支持');
  const wallet=p.read<any>('wallet'),current=wallet?.res?.[String(attr)]??0;integer(current,0,Number.MAX_SAFE_INTEGER);integer(current+amount,0,Number.MAX_SAFE_INTEGER);
 }else if(next===0x7fffffff)throw new GiftError('背包实例序号已满');
 const popup=splitRewardQuantity(selected,amount);
 return{id,times,selected,amount,bind:pick.bind,label,popup};
}
export class GiftSelectionModule implements GameModule {
 readonly name='giftSelection';
 register(reg:ModuleRegistrar){reg.on(17037,ctx=>this.choose(ctx));}
 private choose(ctx:GameContext){
  const p=ctx.session.player;if(!p)return;
  const original=ctx.session,session=Object.create(original);
  session.send=(cmd:number,value:Record<string,unknown>)=>{const copy=structuredClone(value);p.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
  try{p.commitMutation(()=>{
   assertEconomicState(ctx,['bag','wallet']);
   const previous={...(p.peek<{res:Record<string,number>}>('wallet')?.res??{})};
   const q=plan(ctx);
   if(!removeItemById(p,q.id,q.times))throw new GiftError('礼包数量已改变');
   if(q.label){if(!addByLabel(p,q.label,q.amount))throw new GiftError('礼包资源未支持');}
   else{const item=addEquipItem(p,q.selected,[],0,q.bind);item.num=q.amount;}
   assertEconomicRewardState(ctx,previous);
   pushRoleData(ctx.session);
   ctx.session.send(17000,new BagModule().payload(p,StorageType.backpack));
   ctx.session.send(17037,{res:1,code:0});
   pushGainPopup(ctx.session,{items:q.popup});
  });}
  catch(error){ctx.world.log.error('自选礼包保存失败 rid='+p.rid+': '+String(error));original.send(17037,{res:0,code:error instanceof GiftError?error.code:2150031});}
 }
}
