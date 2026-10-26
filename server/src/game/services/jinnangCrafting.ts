/** Original 34 specified gold-silk recipes; repeated selected IDs represent distinct owned stack units. */
import type {GameContext} from '../types.ts';
import {parseDescriptors} from './rewards.ts';
import {BAG_VOLUME} from '../modules/bag.ts';
export class JinnangCraftError extends Error {}
const integer=(v:unknown,min=1,max=0x7fffffff):number=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new JinnangCraftError('锦囊合成参数或存档无效');return v;};
export function jinnangCraftPlan(ctx:GameContext){
 const p=ctx.session.player!,data=ctx.world.deps.data,target=integer(ctx.data.aim_bid),row=data.record<any>('comb_data','5',target),cfg=data.record<any>('item_data','get_data',target),base=data.record<any>('hero_jinnang_data','infoBase',target);
 if(!Number.isSafeInteger(p.lev)||p.lev<90)throw new JinnangCraftError('锦囊合成需主角90级');
 if(!row||row.num!==3||row.group!==5||row.type!==3||cfg?.group!==5||cfg.type!==4||cfg.color!==6||base?.type!==1)throw new JinnangCraftError('普通金色锦囊配方不存在');
 if(!Array.isArray(ctx.data.cost_items)||ctx.data.cost_items.length!==row.num)throw new JinnangCraftError('请精确选择3个普通红色锦囊');
 const raw=row.currency_loss,entries=raw&&typeof raw==='object'?('type'in raw?[raw]:Object.values(raw)):[],fees=parseDescriptors(raw);let coin=0;
 if(!fees.length||fees.length!==entries.length)throw new JinnangCraftError('锦囊合成费用缺失');
 for(const fee of fees){if(fee.type!=='loss'||fee.label!=='coin')throw new JinnangCraftError('锦囊合成费用配置无效');coin=integer(coin+integer(fee.num),1,0xffffffff);}
 const current=integer(p.read<any>('wallet')?.res?.['-2']??0,0,0xffffffff);if(current<coin)throw new JinnangCraftError('铜钱不足');
 const bag=p.read<any>('bag'),hero=p.read<any>('hero');if(!bag||!Array.isArray(bag.items))throw new JinnangCraftError('锦囊材料不存在');
 if(hero&&!Array.isArray(hero.heroes))throw new JinnangCraftError('武将存档无效');const worn=new Set<number>();
 for(const h of hero?.heroes??[])for(const key of ['eqm_list','weapon_list','jinnang_list','seal_list','jade_list','horse_list','dragon_eqm_list']){const list=h[key];if(list!==undefined&&!Array.isArray(list))throw new JinnangCraftError('穿戴存档无效');for(const e of list??[])if(Number.isSafeInteger(Number(e?.id))&&Number(e.id)>0)worn.add(Number(e.id));}
 const stock=new Map<number,any>();let maximum=0;for(const item of bag.items){const id=integer(item.id);integer(item.base_id);integer(item.num);integer(item.bind,0,1);if(stock.has(id))throw new JinnangCraftError('背包实例重复');stock.set(id,item);maximum=Math.max(maximum,id);}
 const next=integer(bag.next_id);if(next<=maximum)throw new JinnangCraftError('背包实例序号冲突');integer(next+1);
 const consumed=new Map<number,number>();for(const chosen of ctx.data.cost_items){const id=integer(chosen?.item_id),item=stock.get(id);if(!item)throw new JinnangCraftError('锦囊材料不存在');
  const c=data.record<any>('item_data','get_data',item.base_id),b=data.record<any>('hero_jinnang_data','infoBase',item.base_id),attrs=item.exattr??[];
  if(c?.group!==row.group||c.type!==row.type||c.color!==5||b?.type!==1)throw new JinnangCraftError('材料必须为普通红色锦囊');
  if(!Array.isArray(attrs)||worn.has(id)||Number(item.lev??0)!==0||attrs.some((a:any)=>Number(a?.value)!==0))throw new JinnangCraftError('不能消耗已穿戴或培养的锦囊');
  const amount=(consumed.get(id)??0)+1;if(amount>item.num)throw new JinnangCraftError('所选锦囊数量不足');consumed.set(id,amount);
 }
 let depleted=0;for(const [id,num]of consumed)if(stock.get(id).num===num)depleted++;
 if(bag.items.length-depleted+1+BAG_VOLUME>32767)throw new JinnangCraftError('背包空间不足，请先整理物品');
 return{target,coin,consumed};
}
