/** Resource packs and original fixed/random gifts planned without consuming inventory. */
import type {GameContext} from '../types.ts';
import {labelToAttr,resourceLabelOfItem} from './attrs.ts';
import {ConsumableError} from './consumableError.ts';
export {ConsumableError} from './consumableError.ts';
import {giftRewardsPlan,type RandomGiftState} from './randomGift.ts';
import {splitRewardQuantity} from './rewards.ts';
export interface ConsumableReward {base_id:number;num:number;bind:number;label?:string}
export function isOrdinaryConsumable(cfg:any):boolean {
 return cfg?.group===2&&cfg.type===1||cfg?.group===10&&cfg.effect&&typeof cfg.effect==='object'&&Object.keys(cfg.effect).some(k=>['coin','gold','gold_bind'].includes(k));
}
function integer(value:unknown,min=1,max=0x7fffffff):number {
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw new ConsumableError('道具使用数量或配置无效');return value;
}
export function consumablePlan(ctx:GameContext,id:number,quantity:number): {rewards:ConsumableReward[];popup:{base_id:number;num:number}[];random?:RandomGiftState}{
 integer(id);integer(quantity);const p=ctx.session.player!,bag=p.read<any>('bag');
 if(!bag||!Array.isArray(bag.items))throw new ConsumableError('背包存档无效');
 const next=integer(bag.next_id),ids=new Set<number>();let maximum=0;
 for(const item of bag.items){const itemId=integer(item.id);integer(item.num);if(ids.has(itemId))throw new ConsumableError('背包实例重复');ids.add(itemId);maximum=Math.max(maximum,itemId);}
 if(next<=maximum)throw new ConsumableError('背包实例序号无效');
 const source=bag.items.find((i:any)=>i.id===id);if(!source||source.num<quantity)throw new ConsumableError('道具数量不足');
 const cfg=ctx.world.deps.data.record<any>('item_data','get_data',source.base_id);
 if(cfg?.use_type!==1||cfg.condition!==''&&cfg.condition!==undefined)throw new ConsumableError('道具使用条件未支持');
 const rewards:ConsumableReward[]=[];let random:RandomGiftState|undefined;
 if(cfg.group===10){
  if(!cfg.effect||typeof cfg.effect!=='object'||Array.isArray(cfg.effect))throw new ConsumableError('道具效果缺失');
  const base:Record<string,number>={coin:4,gold:2,gold_bind:3};
  for(const [label,value]of Object.entries(cfg.effect)){
   if(!Object.hasOwn(base,label)||typeof value!=='string'&&typeof value!=='number'||typeof value==='string'&&!value.trim())throw new ConsumableError('道具效果未支持');
   rewards.push({base_id:base[label],num:integer(integer(Number(value))*quantity,1,0xffffffff),bind:1,label});
  }
 }else if(cfg.group===2&&cfg.type===1){
  const gift=giftRewardsPlan(ctx,source.base_id,quantity);rewards.push(...gift.rewards);random=gift.random;
 }else throw new ConsumableError('道具效果未支持');
 if(!rewards.length)throw new ConsumableError('道具奖励缺失');
 const merged=new Map<string,ConsumableReward>();
 for(const reward of rewards){
  const item=ctx.world.deps.data.record<any>('item_data','get_data',reward.base_id);if(!item)throw new ConsumableError('礼包奖励道具缺失');
  const label=reward.label??resourceLabelOfItem(reward.base_id);if(item.group===17&&!label)throw new ConsumableError('礼包资源未支持');if(label)reward.label=label;
  const key=reward.base_id+':'+reward.bind,old=merged.get(key);if(old)old.num=integer(old.num+reward.num,1,label==='exp'?Number.MAX_SAFE_INTEGER:label?0xffffffff:0x7fffffff);else merged.set(key,reward);
 }
 const result=[...merged.values()],wallet=p.read<any>('wallet'),resources=new Map<string,number>(),popupTotals=new Map<number,number>();let itemCount=0;
 for(const reward of result){
  popupTotals.set(reward.base_id,integer((popupTotals.get(reward.base_id)??0)+reward.num,1,reward.label==='exp'?Number.MAX_SAFE_INTEGER:reward.label?0xffffffff:0x7fffffff));
  if(reward.label)resources.set(reward.label,integer((resources.get(reward.label)??0)+reward.num,1,Number.MAX_SAFE_INTEGER));else itemCount++;
 }
 for(const [label,amount] of resources){const attr=labelToAttr(label);if(attr===undefined)throw new ConsumableError('礼包资源未支持');const current=wallet?.res?.[String(attr)]??0;integer(current,0,Number.MAX_SAFE_INTEGER);integer(current+amount,0,['coin','gold','hero_exp'].includes(label)?0xffffffff:Number.MAX_SAFE_INTEGER);}

 const popup:{base_id:number;num:number}[]=[];
 for(const reward of result){const rows=splitRewardQuantity(reward.base_id,reward.num);if(popup.length+rows.length>32767)throw new ConsumableError('奖励条目超过客户端显示容量');popup.push(...rows);}
 integer(next+itemCount,1,0x7fffffff);return{rewards:result,popup,...(random?{random}:{})};
}
