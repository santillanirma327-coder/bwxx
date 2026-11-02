import type {GameContext} from '../types.ts';
import type {GameData} from '../../data/configLoader.ts';
import {parseDescriptors, grantByDesc, type GrantResult} from './rewards.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {labelToAttr} from './attrs.ts';

export class JingzhouChamberError extends Error {}
type Offer = {sku:number; origin:number; price:number; limit:number; awardId:number};
type Term = {id:number; start:number; end:number; entrance:number; offers:Offer[]};
type TermSave = {start:number; end:number; bought:Record<string,number>};
type Save = {version:1; terms:Record<string,TermSave>};
const KEY = 'jingzhouChamber';
const object = (v:unknown):v is Record<string,any> => !!v && typeof v==='object' && !Array.isArray(v);
const int = (v:unknown, min=0, max=0x7fffffff):v is number => typeof v==='number' && Number.isSafeInteger(v) && v>=min && v<=max;
const fail = (message:string):never => {throw new JingzhouChamberError(message);};

/** activity2701/type27 is distinct from charge.type16 and from the tax activity. */
function catalog(data:GameData):Term[] {
  const ids=new Set<number>();
  const terms=data.records<any>('activity_data','2').filter(r=>r.activity_id===2701).map(r=>{
    if(!int(r.id,1)||ids.has(r.id)||r.type!==27||!int(r.start_time,1)||!int(r.end_time,r.start_time)||r.end_time===0x7fffffff
      || r.condition!=='' || r.entrance!==''&&!int(r.entrance,0,3) || typeof r.rules!=='string'
      || !/^\[\{\d+,\d+,\d+,\d+,\d+\}(,\{\d+,\d+,\d+,\d+,\d+\})*\]$/.test(r.rules)) fail('荆州商会活动配置异常');
    ids.add(r.id);const skus=new Set<number>();
    const offers=[...r.rules.matchAll(/\{([\d,]+)\}/g)].map(m=>{
      const [sku,origin,price,limit,awardId]=m[1].split(',').map(Number),product=data.record<any>('charge_data','product',sku);
      if(![1601,1602,1603].includes(sku)||skus.has(sku)||!product||product.type!==16||product.price!==price
        || !int(origin,1,32767)||!int(price,1,32767)||!int(limit,1,32767)||!int(awardId,1)) fail('荆州商会商品、价格或限购配置异常');
      skus.add(sku);return {sku,origin,price,limit,awardId};
    });
    if(offers.length!==3)fail('荆州商会商品列表不完整');
    return {id:r.id,start:r.start_time,end:r.end_time,entrance:Number(r.entrance)||0,offers};
  }).sort((a,b)=>a.start-b.start);
  for(let i=1;i<terms.length;i++)if(terms[i].start<=terms[i-1].end)fail('荆州商会活动时间重叠');
  return terms;
}
function award(data:GameData,offer:Offer):Record<string,unknown> {
  const raw=data.record<any>('activity_data','3',offer.awardId)?.award,ds=parseDescriptors(raw);
  if(!object(raw)||!ds.length||ds.length>4||ds.length!==Object.keys(raw).length||ds.some(d=>d.type!=='gain'||d.label!=='item'
    || !int(d.base_id,1)||!int(d.num,1)||!data.record('item_data','get_data',d.base_id))) fail('荆州商会奖励配置异常');
  return raw;
}
function assertSave(value:unknown,terms:Term[]):asserts value is Save|undefined {
  if(value===undefined)return;
  if(!object(value)||value.version!==1||!object(value.terms))fail('荆州商会存档异常，请联系管理员修复');
  for(const [key,s]of Object.entries(value.terms)){
    const t=terms.find(t=>String(t.id)===key);
    if(!t||!object(s)||s.start!==t.start||s.end!==t.end||!object(s.bought))fail('荆州商会期次存档异常');
    for(const [sku,count]of Object.entries(s.bought)){
      const o=t.offers.find(o=>String(o.sku)===sku);if(!o||!int(count,0,o.limit))fail('荆州商会购买次数异常');
    }
  }
}
/** Read SQL and pending independently; neither a query nor rejection creates or repairs a save. */
function read(ctx:GameContext,terms:Term[]):Save|undefined {
  const p=ctx.session.player!,repo=ctx.world.deps.repo;
  const durable=repo.loadModule<unknown>(p.rid,KEY,undefined);
  if(durable===undefined&&repo.listModules(p.rid).includes(KEY))fail('荆州商会持久存档无法读取');
  assertSave(durable,terms);const pending=p.peek<unknown>(KEY);assertSave(pending,terms);
  const merged=structuredClone(pending===undefined?durable:pending);
  if(merged&&durable)for(const [key,old]of Object.entries(durable.terms)){
    const current=merged.terms[key]??=structuredClone(old);
    for(const [sku,count]of Object.entries(old.bought))current.bought[sku]=Math.max(current.bought[sku]??0,count);
  }
  return merged;
}
function prepare(ctx:GameContext) {
  const terms=catalog(ctx.world.deps.data),save=read(ctx,terms),now=ctx.world.now();
  if(!int(now,1))fail('荆州商会服务器时间异常');
  // A clock rollback must not reopen unpurchased SKUs in an older period.
  if(save&&Object.values(save.terms).some(t=>t.start>now))fail('荆州商会服务器日期早于已有购买记录');
  const term=terms.find(t=>now>=t.start&&now<=t.end);
  if(term)for(const offer of term.offers)award(ctx.world.deps.data,offer);
  return {terms,save,term};
}
export function bindJingzhouChamber(ctx:GameContext):void {
  const data=ctx.world.deps.data;
  ctx.world.deps.repo.setModuleValidator(KEY,value=>assertSave(value,catalog(data)));
}
export function chamberActivityEntries(ctx:GameContext) {
  try {const {term}=prepare(ctx);return term?[{activity_id:2701,start_time:term.start,end_time:term.end,close_time:term.end+1,status:1,entrance:term.entrance}]:[];}
  catch(error){ctx.world.log.error('荆州商会活动列表拒绝: '+String(error));return [];}
}
export function chamberPayload(ctx:GameContext) {
  const {term,save}=prepare(ctx);
  return {activity_id:2701,status:term?1:0,start_time:term?.start??0,end_time:term?.end??0,slogan:'',list:term?term.offers.map(o=>({
    charge_id:o.sku,origin:o.origin,price:o.price,limit:o.limit,buy_times:save?.terms[term.id]?.bought[o.sku]??0,
    gift_name:ctx.world.deps.data.record<any>('charge_data','product',o.sku)!.name,
    items:parseDescriptors(award(ctx.world.deps.data,o)).map(d=>({base_id:d.base_id,quantity:d.num})),
  })):[]};
}
export function validateChamberPurchase(ctx:GameContext,sku:number,quantity=1) {
  bindJingzhouChamber(ctx);const plan=prepare(ctx),{term,save}=plan;
  if(!term)fail('荆州商会商品未开放或已过期');
  const offer=term.offers.find(o=>o.sku===sku);
  if(!offer)fail('荆州商会不是本期商品');
  const count=save?.terms[term.id]?.bought[sku]??0;
  if(!int(quantity,1)||!int(count+quantity,1,offer.limit))fail('荆州商会商品已达购买上限');
  assertEconomicState(ctx,['wallet','bag','recharge']);return {...plan,term,offer};
}
/** Caller owns the original payment transaction; all notifications follow its durable commit. */
export function deliverChamberProduct(ctx:GameContext,sku:number):GrantResult {
  const {term,save,offer}=validateChamberPurchase(ctx,sku),p=ctx.session.player!,next:Save=save??{version:1,terms:{}};
  const s=next.terms[term.id]??={start:term.start,end:term.end,bought:{}};
  const got=grantByDesc(p,award(ctx.world.deps.data,offer));
  assertEconomicState(ctx,['wallet','bag']);
  for(const asset of got.assets){const attr=labelToAttr(asset.label),value=attr===undefined?undefined:p.peek<any>('wallet')?.res[attr];
    if(!int(value,0,0xffffffff))fail('荆州商会奖励资源超出上限');}
  s.bought[sku]=(s.bought[sku]??0)+1;p.set(KEY,next);
  p.afterCommit(()=>ctx.session.send(19075,{res:1,msg:'',charge_id:sku,buy_times:s.bought[sku]}));return got;
}
