/** Original special-red to special-gold rates; explicit local failure loss, durable private entropy. */
import {createHmac,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import type {GameContext} from '../types.ts';
import {BAG_VOLUME} from '../modules/bag.ts';
export class SpecialSilkCraftError extends Error {}
export interface SpecialSilkRandom {version:1;seed:string;draws:number}
export const SPECIAL_SILK_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/special-silk-crafting.json',import.meta.url),'utf8'));
if(SPECIAL_SILK_LOCAL.failurePolicy!=='consume-all-selected-no-refund'||typeof SPECIAL_SILK_LOCAL.failureMessage!=='string'||!SPECIAL_SILK_LOCAL.failureMessage)throw Error('Invalid local special silk settlement');
function integer(value:unknown,min=1,max=0x7fffffff):number{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw new SpecialSilkCraftError('特殊锦囊合成参数或存档无效');return value;}
export function specialSilkCraftPlan(ctx:GameContext){
 const p=ctx.session.player!,data=ctx.world.deps.data,selected=ctx.data.cost_items;
 if(!Number.isSafeInteger(p.lev)||p.lev<190)throw new SpecialSilkCraftError('特殊锦囊合成需主角190级');
 if(!Array.isArray(selected)||selected.length<2||selected.length>5)throw new SpecialSilkCraftError('请选择2至5个红色特殊锦囊');
 const red=integer(data.record<any>('base_data','1',401)?.value),target=integer(data.record<any>('base_data','1',402)?.value),rate=integer(data.record<any>('comb_data','10',selected.length)?.rate,0,100);
 if(red===target)throw new SpecialSilkCraftError('特殊锦囊产物配置无效');
 for(const [id,type,color]of [[red,3,5],[target,4,6]]){const c=data.record<any>('item_data','get_data',id),info=data.record<any>('hero_jinnang_data','infoBase',id);if(c?.group!==5||c.type!==type||c.color!==color||info?.type!==2)throw new SpecialSilkCraftError('特殊锦囊原配置缺失');}
 const bag=p.read<any>('bag'),hero=p.read<any>('hero');if(!bag||!Array.isArray(bag.items))throw new SpecialSilkCraftError('特殊锦囊材料不存在');if(hero&&!Array.isArray(hero.heroes))throw new SpecialSilkCraftError('武将存档无效');
 const worn=new Set<number>();for(const h of hero?.heroes??[])for(const key of ['eqm_list','weapon_list','jinnang_list','seal_list','jade_list','horse_list','dragon_eqm_list']){const list=h[key];if(list!==undefined&&!Array.isArray(list))throw new SpecialSilkCraftError('穿戴存档无效');for(const e of list??[])if(Number.isSafeInteger(Number(e?.id))&&Number(e.id)>0)worn.add(Number(e.id));}
 const stock=new Map<number,any>();let maximum=0;for(const item of bag.items){const id=integer(item.id);integer(item.base_id);integer(item.num);integer(item.bind,0,1);if(stock.has(id))throw new SpecialSilkCraftError('背包实例重复');stock.set(id,item);maximum=Math.max(maximum,id);}
 const next=integer(bag.next_id);if(next<=maximum||worn.has(next))throw new SpecialSilkCraftError('背包实例序号冲突');integer(next+1);
 const consumed=new Map<number,number>();for(const s of selected){const id=integer(s?.item_id),item=stock.get(id);if(!item||item.base_id!==red)throw new SpecialSilkCraftError('材料必须为红色特殊锦囊');const attrs=item.exattr??[];if(!Array.isArray(attrs)||worn.has(id)||Number(item.lev??0)!==0||attrs.some((a:any)=>Number(a?.value)!==0))throw new SpecialSilkCraftError('不能消耗已穿戴或洗炼的特殊锦囊');const n=(consumed.get(id)??0)+1;if(n>item.num)throw new SpecialSilkCraftError('所选特殊锦囊数量不足');consumed.set(id,n);}
 let depleted=0;for(const [id,n]of consumed)if(stock.get(id).num===n)depleted++;if(bag.items.length-depleted+1+BAG_VOLUME>32767)throw new SpecialSilkCraftError('背包空间不足，请先整理物品');
 const saved=p.read<SpecialSilkRandom>('specialSilkCrafting');if(saved!==undefined&&(!saved||saved.version!==1||typeof saved.seed!=='string'||!/^[0-9a-f]{64}$/.test(saved.seed)||!Number.isSafeInteger(saved.draws)||saved.draws<0))throw new SpecialSilkCraftError('特殊锦囊抽取存档无效');
 let random:SpecialSilkRandom|undefined,won=rate===100;
 if(rate<100){random=saved?{...saved}:{version:1,seed:randomBytes(32).toString('hex'),draws:0};integer(random.draws+1,0,Number.MAX_SAFE_INTEGER);const limit=0x100000000-0x100000000%100;let value:number|undefined;for(let attempt=0;attempt<64;attempt++){const n=createHmac('sha256',random.seed).update('special-silk-v1:'+p.rid+':'+random.draws+':'+attempt).digest().readUInt32BE(0);if(n<limit){value=n%100;break;}}if(value===undefined)throw new SpecialSilkCraftError('特殊锦囊抽取失败，请重试');random.draws++;won=value<rate;}
 return{target,rate,won,consumed,random};
}
