/** Original bag-sale prices, with whole-request validation before any removal. */
import type {GameContext} from '../types.ts';
import {parseDescriptors} from './rewards.ts';
import {labelToAttr} from './attrs.ts';
import {ErrorCode} from '../../core/errorCode.ts';
export class BagSaleError extends Error {
 code:number;
 constructor(message:string,code:number=ErrorCode.BAD_PARAM){super(message);this.code=code;}
}
const integer=(v:unknown,min=1,max=0x7fffffff):number=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new BagSaleError('出售参数或存档无效');return v;};
export function bagSalePlan(ctx:GameContext){
 if(ctx.data.type!==2||!Array.isArray(ctx.data.list)||!ctx.data.list.length||ctx.data.list.length>65535)throw new BagSaleError('请使用背包道具出售入口');
 const p=ctx.session.player!,bag=p.read<any>('bag'),hero=p.read<any>('hero'),wallet=p.read<any>('wallet');
 if(!bag||!Array.isArray(bag.items))throw new BagSaleError('物品不存在',ErrorCode.ITEM_MISSING);
 const stock=new Map<number,any>();for(const item of bag.items){const id=integer(item.id);integer(item.base_id);integer(item.num);if(stock.has(id))throw new BagSaleError('背包实例重复');stock.set(id,item);}
 if(hero&&!Array.isArray(hero.heroes))throw new BagSaleError('武将存档无效');const worn=new Set<number>();
 for(const h of hero?.heroes??[])for(const key of ['eqm_list','weapon_list','jinnang_list','seal_list','jade_list','horse_list','dragon_eqm_list']){
  const list=h[key];if(list!==undefined&&!Array.isArray(list))throw new BagSaleError('穿戴存档无效');for(const it of list??[])if(Number.isSafeInteger(Number(it?.id))&&Number(it.id)>0)worn.add(Number(it.id));
 }
 const seen=new Set<number>(),sold:{id:number;quantity:number}[]=[],resources=new Map<string,number>();
 for(const request of ctx.data.list){
  const id=integer(request?.id),quantity=integer(request?.quantity);if(seen.has(id))throw new BagSaleError('出售实例重复');seen.add(id);
  const item=stock.get(id);if(!item)throw new BagSaleError('物品不存在',ErrorCode.ITEM_MISSING);if(item.num<quantity)throw new BagSaleError('物品数量不足',ErrorCode.ITEM_SHORT);
  const attrs=item.exattr??[];if(!Array.isArray(attrs)||worn.has(id)||Number(item.lev??0)!==0||attrs.some((a:any)=>Number(a?.value)!==0))throw new BagSaleError('请先保留已穿戴或培养的物品',1001037);
  const cfg=ctx.world.deps.data.record<any>('item_data','get_data',item.base_id),raw=cfg?.sell_prize,entries=raw&&typeof raw==='object'?('type'in raw?[raw]:Object.values(raw)):[],price=parseDescriptors(raw);
  if(cfg?.can_sell!==1||!price.length||price.length!==entries.length)throw new BagSaleError('物品没有可用的原始售价',1001037);
  for(const row of price){const attr=labelToAttr(row.label);if(row.type!=='gain'||!['coin','gold','strategy','ancient_iron'].includes(row.label)||attr===undefined||attr>=0)throw new BagSaleError('出售收益配置无效');
   const amount=integer(integer(row.num)*quantity,1,0xffffffff);resources.set(row.label,integer((resources.get(row.label)??0)+amount,1,0xffffffff));
  }
  sold.push({id,quantity});
 }
 for(const [label,amount]of resources){const current=wallet?.res?.[String(labelToAttr(label))]??0;integer(current,0,0xffffffff);integer(current+amount,0,0xffffffff);}
 const gold=integer(resources.get('gold')??0,0,0x7fffffff);return{sold,resources,gold};
}
