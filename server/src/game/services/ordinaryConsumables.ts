/** Deterministic resource packs and complete fixed gifts only. Random pools remain explicit errors. */
import type {GameContext} from '../types.ts';
import {labelToAttr,resourceLabelOfItem} from './attrs.ts';
export class ConsumableError extends Error {}
export interface ConsumableReward {base_id:number;num:number;bind:number;label?:string}
export function isOrdinaryConsumable(cfg:any):boolean {
 return cfg?.group===2&&cfg.type===1||cfg?.group===10&&cfg.effect&&typeof cfg.effect==='object'&&Object.keys(cfg.effect).some(k=>['coin','gold','gold_bind'].includes(k));
}
function integer(value:unknown,min=1,max=0x7fffffff):number {
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw new ConsumableError('道具使用数量或配置无效');return value;
}
export function consumablePlan(ctx:GameContext,id:number,quantity:number):ConsumableReward[]{
 integer(id);integer(quantity);const p=ctx.session.player!,bag=p.read<any>('bag');
 if(!bag||!Array.isArray(bag.items))throw new ConsumableError('背包存档无效');
 const next=integer(bag.next_id),ids=new Set<number>();let maximum=0;
 for(const item of bag.items){const itemId=integer(item.id);integer(item.num);if(ids.has(itemId))throw new ConsumableError('背包实例重复');ids.add(itemId);maximum=Math.max(maximum,itemId);}
 if(next<=maximum)throw new ConsumableError('背包实例序号无效');
 const source=bag.items.find((i:any)=>i.id===id);if(!source||source.num<quantity)throw new ConsumableError('道具数量不足');
 const cfg=ctx.world.deps.data.record<any>('item_data','get_data',source.base_id);
 if(cfg?.use_type!==1||cfg.condition!==''&&cfg.condition!==undefined)throw new ConsumableError('道具使用条件未支持');
 const rewards:ConsumableReward[]=[];
 if(cfg.group===10){
  if(!cfg.effect||typeof cfg.effect!=='object'||Array.isArray(cfg.effect))throw new ConsumableError('道具效果缺失');
  const base:Record<string,number>={coin:4,gold:2,gold_bind:3};
  for(const [label,value]of Object.entries(cfg.effect)){
   if(!Object.hasOwn(base,label)||typeof value!=='string'&&typeof value!=='number'||typeof value==='string'&&!value.trim())throw new ConsumableError('道具效果未支持');
   rewards.push({base_id:base[label],num:integer(integer(Number(value))*quantity),bind:1,label});
  }
 }else if(cfg.group===2&&cfg.type===1){
  const gift=ctx.world.deps.data.record<any>('item_gift_data','@1',source.base_id),rules=gift?.rule;
  if(!rules||typeof rules!=='object'||Array.isArray(rules)||!Object.keys(rules).length)throw new ConsumableError('礼包奖励缺失');
  if(gift.cond!==''||gift.loss!=='')throw new ConsumableError('礼包额外条件未支持');
  if(integer(gift.num)!==Object.keys(rules).length)throw new ConsumableError('随机礼包规则仍待核验');
  for(const row of Object.values<any>(rules))rewards.push({base_id:integer(row?.base_id),num:integer(integer(row?.num)*quantity),bind:integer(row?.bind,0,1)});
 }else throw new ConsumableError('道具效果未支持');
 if(!rewards.length)throw new ConsumableError('道具奖励缺失');
 const merged=new Map<string,ConsumableReward>();
 for(const reward of rewards){
  const item=ctx.world.deps.data.record<any>('item_data','get_data',reward.base_id);if(!item)throw new ConsumableError('礼包奖励道具缺失');
  const label=reward.label??resourceLabelOfItem(reward.base_id);if(item.group===17&&!label)throw new ConsumableError('礼包资源未支持');if(label)reward.label=label;
  const key=reward.base_id+':'+reward.bind,old=merged.get(key);if(old)old.num=integer(old.num+reward.num);else merged.set(key,reward);
 }
 const result=[...merged.values()],wallet=p.read<any>('wallet');let itemCount=0;
 for(const reward of result){
  if(reward.label){const attr=labelToAttr(reward.label);if(attr===undefined)throw new ConsumableError('礼包资源未支持');const current=wallet?.res?.[String(attr)]??0;integer(current,0,Number.MAX_SAFE_INTEGER);integer(current+reward.num,0,['coin','gold','hero_exp'].includes(reward.label)?0xffffffff:Number.MAX_SAFE_INTEGER);}
  else itemCount++;
 }
 integer(next+itemCount,1,0x7fffffff);return result;
}
