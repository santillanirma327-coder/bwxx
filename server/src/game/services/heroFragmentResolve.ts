/** Native group-four fragment dismantling, using the three original comb_data#9 reward bands. */
import type {GameContext} from '../types.ts';
import {parseDescriptors} from './rewards.ts';
import {labelToAttr} from './attrs.ts';
import {BAG_VOLUME} from '../modules/bag.ts';
export class HeroFragmentResolveError extends Error {}
const integer=(value:unknown,min=1,max=0x7fffffff):number=>{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw new HeroFragmentResolveError('武将碎片分解参数或存档无效');return value;};
export function heroFragmentResolvePlan(ctx:GameContext){
 const p=ctx.session.player!,data=ctx.world.deps.data,id=integer(ctx.data.id),quantity=integer(ctx.data.quantity),bag=p.read<any>('bag');
 if(!bag||!Array.isArray(bag.items))throw new HeroFragmentResolveError('武将碎片不存在');const stock=new Map<number,any>();let maximum=0;for(const item of bag.items){const key=integer(item.id);integer(item.base_id);integer(item.num);integer(item.bind,0,1);if(stock.has(key))throw new HeroFragmentResolveError('背包实例重复');stock.set(key,item);maximum=Math.max(maximum,key);}
 const source=stock.get(id);if(!source||source.num<quantity)throw new HeroFragmentResolveError('所选武将碎片数量不足');
 const cfg=data.record<any>('item_data','get_data',source.base_id);if(cfg?.group!==4||!Number.isSafeInteger(cfg.color)||!Number.isSafeInteger(cfg.lev)||!Number.isSafeInteger(p.lev)||p.lev<cfg.lev)throw new HeroFragmentResolveError('该物品不能分解为武将材料');
 const recipes=Object.values<any>(data.sheet('comb_data','9')).filter(r=>r?.group===cfg.group&&r.color===cfg.color);if(recipes.length!==1)throw new HeroFragmentResolveError('武将碎片原分解配方缺失或重复');
 const hero=p.read<any>('hero'),worn=new Set<number>();if(hero&&!Array.isArray(hero.heroes))throw new HeroFragmentResolveError('武将存档无效');for(const h of hero?.heroes??[])for(const key of ['eqm_list','weapon_list','jinnang_list','seal_list','jade_list','horse_list','dragon_eqm_list']){const list=h[key];if(list!==undefined&&!Array.isArray(list))throw new HeroFragmentResolveError('穿戴存档无效');for(const e of list??[])if(Number.isSafeInteger(Number(e?.id))&&Number(e.id)>0)worn.add(Number(e.id));}
 const attrs=source.exattr??[];if(worn.has(id)||!Array.isArray(attrs)||Number(source.lev??0)!==0||attrs.some((a:any)=>Number(a?.value)!==0))throw new HeroFragmentResolveError('不能分解已穿戴或培养的材料');
 const raw=recipes[0].gain,entries=raw&&typeof raw==='object'?('type'in raw?[raw]:Object.values(raw)):[],gains=parseDescriptors(raw);if(!gains.length||gains.length!==entries.length)throw new HeroFragmentResolveError('武将碎片分解奖励配置缺失');
 const assets=new Map<string,number>(),items=new Map<string,{base_id:number;num:number;bind:number;mergeId?:number}>();
 for(const r of gains){if(r.type!=='gain')throw new HeroFragmentResolveError('武将碎片分解奖励无效');const n=integer(integer(r.num)*quantity);if(r.label==='item'){const bid=integer(r.base_id),bind=integer(r.bind,0,1),c=data.record<any>('item_data','get_data',bid);if(!c||c.group===17||bid===source.base_id)throw new HeroFragmentResolveError('武将碎片原实物奖励无效');const key=bid+':'+bind,prior=items.get(key);items.set(key,{base_id:bid,bind,num:integer((prior?.num??0)+n)});}else{if(!['hero_exp','hero_soul'].includes(r.label)||labelToAttr(r.label)===undefined)throw new HeroFragmentResolveError('武将碎片原资源奖励无效');assets.set(r.label,integer((assets.get(r.label)??0)+n));}}
 const wallet=p.read<any>('wallet');for(const [label,n]of assets){const cur=integer(wallet?.res?.[String(labelToAttr(label))]??0,0,0xffffffff);integer(cur+n,0,0xffffffff);}
 let newItems=0;for(const row of items.values()){const merge=bag.items.find((i:any)=>i.base_id===row.base_id&&i.bind===row.bind&&Number(i.lev??0)===0&&(!Array.isArray(i.exattr)?i.exattr===undefined:i.exattr.length===0)&&!worn.has(i.id));if(merge){integer(merge.num+row.num);row.mergeId=merge.id;}else newItems++;}
 const next=integer(bag.next_id);if(next<=maximum)throw new HeroFragmentResolveError('背包实例序号冲突');integer(next+newItems);for(let n=0;n<newItems;n++)if(worn.has(next+n))throw new HeroFragmentResolveError('背包与穿戴实例冲突');
 if(bag.items.length-(source.num===quantity?1:0)+newItems+BAG_VOLUME>32767)throw new HeroFragmentResolveError('背包空间不足，请先整理物品');
 return{id,quantity,items:[...items.values()],assets:[...assets].map(([label,num])=>({label,num}))};
}
