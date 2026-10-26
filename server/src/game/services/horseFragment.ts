/** Pure original horse-fragment planning, including independent-instance wire capacity. */
import type {GameContext} from '../types.ts';
import {BAG_VOLUME} from '../modules/bag.ts';
export class HorseFragmentError extends Error {}
const integer=(v:unknown,min=1,max=0x7fffffff):number=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new HorseFragmentError('战马合成参数或配置无效');return v;};
export function horseFragmentPlan(ctx:GameContext){
 const p=ctx.session.player!,bid=integer(ctx.data.pieces_bid),num=integer(ctx.data.num,1,32767),data=ctx.world.deps.data;
 const recipe=data.record<any>('comb_data','7',bid),fragment=data.record<any>('item_data','get_data',bid);
 if(!recipe||fragment?.group!==32)throw new HorseFragmentError('战马碎片配方不存在');
 const need=integer(recipe.num),horseId=integer(recipe.horse_id),horse=data.record<any>('hero_horse_data','hero_horse_data',horseId),item=data.record<any>('item_data','get_data',horseId),wear=data.record<any>('hero_horse_data','hero_horse_wear',horseId),open=data.record<any>('hero_horse_data','hero_horse_key','open_lev');
 if(horse?.horse_id!==horseId||item?.group!==31||wear?.horse_id!==horseId)throw new HorseFragmentError('战马产物配置不完整');
 if(p.lev<Math.max(integer(open?.val),integer(fragment.lev,0,32767)))throw new HorseFragmentError('尚未达到战马合成等级');
 const bag=p.read<any>('bag'),heroes=p.read<any>('hero');if(!bag||!Array.isArray(bag.items))throw new HorseFragmentError('战马碎片不足');
 if(heroes&&!Array.isArray(heroes.heroes))throw new HorseFragmentError('武将存档无效');const worn=new Set<number>();
 for(const h of heroes?.heroes??[])for(const key of ['eqm_list','weapon_list','jinnang_list','seal_list','jade_list','horse_list','dragon_eqm_list']){
  const list=h[key];if(list!==undefined&&!Array.isArray(list))throw new HorseFragmentError('穿戴存档无效');for(const e of list??[])if(Number.isSafeInteger(Number(e?.id))&&Number(e.id)>0)worn.add(Number(e.id));
 }
 const ids=new Set<number>(),stock:{id:number;num:number;bind:number}[]=[];let maximum=0;
 for(const row of bag.items){const id=integer(row.id);integer(row.base_id);integer(row.num);integer(row.bind,0,1);if(ids.has(id))throw new HorseFragmentError('背包实例重复');ids.add(id);maximum=Math.max(maximum,id);
  const attrs=row.exattr??[];if(!Array.isArray(attrs))throw new HorseFragmentError('物品属性存档无效');
  if(row.base_id===bid&&!worn.has(id)&&Number(row.lev??0)===0&&!attrs.some((a:any)=>Number(a?.value)!==0))stock.push({id,num:row.num,bind:row.bind});
 }
 const next=integer(bag.next_id);if(next<=maximum)throw new HorseFragmentError('背包实例序号冲突');integer(next+num);
 let remaining=integer(need*num),depleted=0;const consumed=new Map<number,number>();
 for(const row of stock.sort((a,b)=>b.bind-a.bind||a.id-b.id)){const take=Math.min(remaining,row.num);if(take){consumed.set(row.id,take);remaining-=take;if(take===row.num)depleted++;}if(!remaining)break;}
 if(remaining)throw new HorseFragmentError('战马碎片不足');
 if(bag.items.length-depleted+num+BAG_VOLUME>32767)throw new HorseFragmentError('背包空间不足，请先整理物品');
 return{horseId,num,consumed};
}
