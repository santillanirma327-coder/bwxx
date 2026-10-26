/** Ordinary recipe planning is read-only; execution removes only the planned plain instances. */
import type {GameContext} from '../types.ts';
import {parseDescriptors} from './rewards.ts';
import {ErrorCode,CURRENCY_SHORT} from '../../core/errorCode.ts';
import {RES_ATTR} from './attrs.ts';
export class CraftError extends Error {code:number;constructor(message:string,code:number=ErrorCode.BAD_PARAM){super(message);this.code=code}}
export interface CraftPlan {coin:number;consumed:Map<number,number>;gains:{base_id:number;num:number;bind:number}[]}
interface Stock {id:number;base_id:number;num:number;bind:number;plain:boolean}
interface Recipe {id:number;type1:number;type2:number;lev:number;coin:number;loss:{base_id:number;num:number}[];gain:{base_id:number;num:number;bind:number}[]}
const integer=(v:unknown,min=1,max=Number.MAX_SAFE_INTEGER)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new CraftError('合成参数无效');return v};
const sum=(a:number,b:number)=>integer(a+b,0);
function raw(ctx:GameContext,id:number):Recipe {
 const row=ctx.world.deps.data.record<any>('comb_data','1',id);if(!row)throw new CraftError('合成配方不存在');
 const descriptors=(value:unknown,kind:'gain'|'loss')=>{const entries=value&&typeof value==='object'?('type'in value?[value]:Object.values(value)):[],list=parseDescriptors(value);if(!list.length||entries.length!==list.length)throw new CraftError('合成配方缺失');
  return list.map(d=>{if(d.type!==kind||d.label!=='item'||!ctx.world.deps.data.record('item_data','get_data',integer(d.base_id)))throw new CraftError('合成配方道具无效');return{base_id:integer(d.base_id),num:integer(d.num),bind:integer(d.bind??1,0,1)}})};
 const loss=descriptors(row.loss,'loss'),gain=descriptors(row.gain,'gain'),fees=parseDescriptors(row.currency_loss);
 let coin=0;if(row.currency_loss===undefined)throw new CraftError('合成费用配置缺失');if(row.currency_loss!==''){const count=Array.isArray(row.currency_loss)?row.currency_loss.length:row.currency_loss&&typeof row.currency_loss==='object'?Object.keys(row.currency_loss).length:0;
  if(!count||count!==fees.length)throw new CraftError('合成费用配置缺失');for(const fee of fees){if(fee.type!=='loss'||fee.label!=='coin')throw new CraftError('合成费用类型无效');coin=sum(coin,integer(fee.num));}}
 if(new Set(loss.map(d=>d.base_id)).size!==loss.length||gain.some(g=>loss.some(l=>l.base_id===g.base_id)))throw new CraftError('合成配方循环或重复');
 return{id,type1:integer(row.type1),type2:integer(row.type2),lev:integer(row.lev),coin,loss,gain};
}
function input(ctx:GameContext){const p=ctx.session.player!,bag=p.read<any>('bag'),hero=p.read<any>('hero'),wallet=p.read<any>('wallet');
 if(bag&&(!Array.isArray(bag.items)||!Number.isSafeInteger(bag.next_id)||bag.next_id<1))throw new CraftError('背包存档无效');
 if(hero&&!Array.isArray(hero.heroes))throw new CraftError('武将存档无效');const worn=new Set<number>();
 for(const h of hero?.heroes??[])for(const key of ['eqm_list','weapon_list','jinnang_list','seal_list','jade_list','horse_list','dragon_eqm_list']){
  const list=h[key];if(list!==undefined&&!Array.isArray(list))throw new CraftError('穿戴存档无效');for(const e of list??[])if(Number.isSafeInteger(Number(e?.id))&&Number(e.id)>0)worn.add(Number(e.id));
 }
 const ids=new Set<number>(),stock:Stock[]=[];
 for(const item of bag?.items??[]){const id=integer(item.id),base_id=integer(item.base_id),num=integer(item.num,1,0x7fffffff),bind=integer(item.bind,0,1);if(ids.has(id))throw new CraftError('背包实例重复');ids.add(id);
  const attrs=item.exattr??[];if(!Array.isArray(attrs))throw new CraftError('装备属性存档无效');
  const plain=!worn.has(id)&&Number(item.lev??0)===0&&!attrs.some((e:any)=>[3,4,11].includes(Number(e?.type))&&Number(e?.value)!==0);
  stock.push({id,base_id,num,bind,plain});
 }
 if(bag&&bag.next_id<=Math.max(0,...ids))throw new CraftError('背包实例序号无效');
 const coin=wallet===undefined?0:integer(wallet?.res?.[String(RES_ATTR.coin)]??0,0);return{stock,coin};
}
function apply(stock:Stock[],recipe:Recipe,times:number,consumed:Map<number,number>,serial:{n:number}){
 for(const cost of recipe.loss){let left=integer(cost.num*times);const candidates=stock.filter(s=>s.plain&&s.base_id===cost.base_id&&s.num>0).sort((a,b)=>b.bind-a.bind||Number(a.id<0)-Number(b.id<0)||a.id-b.id);
  for(const s of candidates){const n=Math.min(s.num,left);s.num-=n;left-=n;if(s.id>0)consumed.set(s.id,sum(consumed.get(s.id)??0,n));if(!left)break}if(left)throw new CraftError('合成材料不足',ErrorCode.ITEM_SHORT);
 }
 for(const gain of recipe.gain)stock.push({id:--serial.n,base_id:gain.base_id,num:integer(gain.num*times,1,0x7fffffff),bind:gain.bind,plain:true});
}
function result(stock:Stock[],coin:number,consumed:Map<number,number>):CraftPlan{const gains=new Map<string,{base_id:number;num:number;bind:number}>();for(const s of stock)if(s.id<0&&s.num>0){const k=s.base_id+':'+s.bind,row=gains.get(k)??{base_id:s.base_id,num:0,bind:s.bind};row.num=integer(sum(row.num,s.num),1,0x7fffffff);gains.set(k,row)}return{coin,consumed,gains:[...gains.values()]}}
export function manualCraftPlan(ctx:GameContext):CraftPlan {
 const recipe=raw(ctx,integer(ctx.data.id,1,32767)),times=integer(ctx.data.num,1,32767);if(ctx.data.bind!==1)throw new CraftError('请使用原生绑定合成入口');
 if(ctx.session.player!.lev<recipe.lev)throw new CraftError('合成等级不足',ErrorCode.LEVEL_SHORT);const {stock,coin}=input(ctx),price=integer(recipe.coin*times,0);if(coin<price)throw new CraftError('铜钱不足',CURRENCY_SHORT.coin);
 const consumed=new Map<number,number>();apply(stock,recipe,times,consumed,{n:0});return result(stock,price,consumed);
}
export function autoCraftPlan(ctx:GameContext):CraftPlan {
 const type=integer(ctx.data.type,1,4),{stock,coin}=input(ctx),consumed=new Map<number,number>(),serial={n:0};let left=Math.min(coin,0xffffffff),price=0;
 const entries=Object.entries(ctx.world.deps.data.sheet<any>('comb_data','1')).filter(([,r])=>r.type1===type&&r.type2===1).sort((a,b)=>Number(a[0])-Number(b[0]));
 for(const [key]of entries){const recipe=raw(ctx,integer(Number(key)));if(ctx.session.player!.lev<recipe.lev)continue;
  let times=Number.MAX_SAFE_INTEGER;for(const cost of recipe.loss){let available=0;for(const s of stock)if(s.plain&&s.base_id===cost.base_id)available=sum(available,s.num);times=Math.min(times,Math.floor(available/cost.num));}
  if(recipe.coin>0)times=Math.min(times,Math.floor(left/recipe.coin));if(times<1)continue;const amount=integer(recipe.coin*times,0);apply(stock,recipe,times,consumed,serial);left-=amount;price=sum(price,amount);
 }
 return result(stock,price,consumed);
}
