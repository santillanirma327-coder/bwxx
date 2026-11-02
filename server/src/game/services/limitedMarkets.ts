import type {GameContext} from '../types.ts';
import type {GameData} from '../../data/configLoader.ts';
import {parseDescriptors,grantByDesc,type GrantResult} from './rewards.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {labelToAttr} from './attrs.ts';

export class LimitedMarketsError extends Error {}
type Offer={sku:number;limit:number;level:number;awardId:number};
type Term={id:number;activityId:number;type:number;start:number;end:number;entrance:number;level:number;offers:Offer[]};
type TermSave={start:number;end:number;bought:Record<string,number>};
type Save={version:1;terms:Record<string,TermSave>};
const KEY='limitedMarkets';
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const int=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=(message:string):never=>{throw new LimitedMarketsError(message);};
function catalog(data:GameData):Term[]{
  const ids=new Set<number>();
  const terms=data.records<any>('activity_data','2').filter(r=>[8,39].includes(r.type)).map(r=>{
    if(!int(r.id,1)||ids.has(r.id)||!([8].includes(r.type)?[801,802,803,804]:[3901,3902,3903]).includes(r.activity_id)
      ||!int(r.start_time,1)||!int(r.end_time,r.start_time)||r.end_time===0x7fffffff
      ||r.entrance!==''&&!int(r.entrance,1,3)||r.condition!==''&&(!object(r.condition)||Object.keys(r.condition).length!==1||!/^\d+$/.test(r.condition.lev))
      ||typeof r.rules!=='string'||!/^\[\{\d+,\d+,\d+(,\d+)?\}(,\{\d+,\d+,\d+(,\d+)?\})*\]$/.test(r.rules))fail('限时商市活动配置异常');
    ids.add(r.id);const level=r.condition===''?1:Number(r.condition.lev),skus=new Set<number>();if(!int(level,1,32767))fail('限时商市活动等级异常');
    const offers=[...r.rules.matchAll(/\{([\d,]+)\}/g)].map(m=>{
      const a=m[1].split(',').map(Number),[sku,limit]=a,awardId=a.at(-1)!,product=data.record<any>('charge_data','product',sku);
      // The original client receives filtered rows. The fourth field is conservatively treated as a minimum level.
      const level=a.length===4?a[2]:1;
      if(!product||![12,21].includes(product.type)||skus.has(sku)||!int(product.price,1,32767)||!int(limit,1,32767)
        ||![1,125,140].includes(level)||!int(awardId,1))fail('限时商市商品、等级或限购配置异常');
      skus.add(sku);return{sku,limit,level,awardId};
    });
    // Legacy blank entrances predate the three client activity containers; use the original SwingGift container.
    return{id:r.id,activityId:r.activity_id,type:r.type,start:r.start_time,end:r.end_time,entrance:r.entrance===''?1:r.entrance,level,offers};
  }).sort((a,b)=>a.start-b.start);
  for(const type of [8,39]){const same=terms.filter(t=>t.type===type);for(let i=1;i<same.length;i++)if(same[i].start<=same[i-1].end)fail('限时商市活动时间重叠');}
  return terms;
}
function award(data:GameData,o:Offer):Record<string,unknown>{
  const raw=data.record<any>('activity_data','3',o.awardId)?.award,ds=parseDescriptors(raw);
  if(!object(raw)||!ds.length||ds.length!==Object.keys(raw).length||ds.some(d=>d.type!=='gain'||d.label!=='item'
    ||!int(d.base_id,1)||!int(d.num,1)||!data.record('item_data','get_data',d.base_id)))fail('限时商市奖励配置异常');
  return raw;
}
function assertSave(value:unknown,terms:Term[]):asserts value is Save|undefined{
  if(value===undefined)return;
  if(!object(value)||value.version!==1||!object(value.terms))fail('限时商市存档异常，请联系管理员修复');
  for(const[key,s]of Object.entries(value.terms)){
    const t=terms.find(t=>String(t.id)===key);
    if(!t||!object(s)||s.start!==t.start||s.end!==t.end||!object(s.bought))fail('限时商市期次存档异常');
    for(const[sku,count]of Object.entries(s.bought)){const o=t.offers.find(o=>String(o.sku)===sku);if(!o||!int(count,0,o.limit))fail('限时商市购买次数异常');}
  }
}
function read(ctx:GameContext,terms:Term[]):Save|undefined{
  const p=ctx.session.player!,repo=ctx.world.deps.repo,durable=repo.loadModule<unknown>(p.rid,KEY,undefined);
  if(durable===undefined&&repo.listModules(p.rid).includes(KEY))fail('限时商市持久存档无法读取');
  assertSave(durable,terms);const pending=p.peek<unknown>(KEY);assertSave(pending,terms);
  const merged=structuredClone(pending===undefined?durable:pending);
  if(merged&&durable)for(const[key,old]of Object.entries(durable.terms)){
    const current=merged.terms[key]??=structuredClone(old);for(const[sku,count]of Object.entries(old.bought))current.bought[sku]=Math.max(current.bought[sku]??0,count);
  }
  return merged;
}
function prepare(ctx:GameContext){
  const terms=catalog(ctx.world.deps.data),save=read(ctx,terms),now=ctx.world.now(),level=ctx.session.player!.lev;
  if(!int(now,1)||!int(level,1,32767))fail('限时商市时间或角色等级异常');
  if(save&&Object.values(save.terms).some(t=>t.start>now))fail('限时商市服务器日期早于已有购买记录');
  const active=terms.filter(t=>now>=t.start&&now<=t.end);
  for(const t of active)for(const o of t.offers)award(ctx.world.deps.data,o);
  return{terms,save,active,level};
}
export function bindLimitedMarkets(ctx:GameContext):void{
  const data=ctx.world.deps.data;ctx.world.deps.repo.setModuleValidator(KEY,(value,previous)=>{
    const terms=catalog(data);assertSave(value,terms);assertSave(previous,terms);
    if(previous)for(const[key,old]of Object.entries(previous.terms))for(const[sku,count]of Object.entries(old.bought))
      if((value?.terms[key]?.bought[sku]??0)<count)fail('限时商市保存不能减少已有购买次数');
  });
}
export function marketActivityEntries(ctx:GameContext){
  try{const{active,level}=prepare(ctx);return active.filter(t=>level>=t.level&&t.offers.some(o=>level>=o.level)).map(t=>({activity_id:t.activityId,start_time:t.start,end_time:t.end,close_time:t.end+1,status:1,entrance:t.entrance}));}
  catch(error){ctx.world.log.error('限时商市活动目录拒绝: '+String(error));return[];}
}
export function marketPayload(ctx:GameContext,type:number,activityId:number){
  const{active,save,level}=prepare(ctx),term=active.find(t=>t.type===type&&t.activityId===activityId&&level>=t.level),visible=term?.offers.filter(o=>level>=o.level)??[];
  return{activity_id:activityId,start_time:term?.start??0,end_time:term?.end??0,status:visible.length?1:0,unique_id:term?.id??0,entrance:term?.entrance??1,
    good_list:visible.map(o=>({charge_id:o.sku,buy_times:o.limit,left_times:o.limit-(save?.terms[term!.id]?.bought[o.sku]??0),
      items:parseDescriptors(award(ctx.world.deps.data,o)).map(d=>({base_id:d.base_id,quantity:d.num}))}))};
}
export function validateMarketPurchase(ctx:GameContext,sku:number,quantity=1){
  bindLimitedMarkets(ctx);const plan=prepare(ctx),matches=plan.active.flatMap(term=>term.offers.filter(o=>o.sku===sku).map(offer=>({term,offer})));
  if(matches.length!==1)fail('限时商市商品未开放、已过期或期次不唯一');
  const{term,offer}=matches[0];if(plan.level<term.level||plan.level<offer.level)fail('未达到限时商市商品开放等级');
  const count=plan.save?.terms[term.id]?.bought[sku]??0;if(!int(quantity,1)||!int(count+quantity,1,offer.limit))fail('限时商市商品已达购买上限');
  assertEconomicState(ctx,['wallet','bag','recharge']);return{...plan,term,offer};
}
/** Recharge owns the gold debit and Player transaction; quota notifications follow its commit. */
export function deliverMarketProduct(ctx:GameContext,sku:number):GrantResult{
  const{term,offer,save}=validateMarketPurchase(ctx,sku),p=ctx.session.player!,next:Save=save??{version:1,terms:{}},s=next.terms[term.id]??={start:term.start,end:term.end,bought:{}};
  const got=grantByDesc(p,award(ctx.world.deps.data,offer));assertEconomicState(ctx,['wallet','bag']);
  for(const asset of got.assets){const attr=labelToAttr(asset.label),value=attr===undefined?undefined:p.peek<any>('wallet')?.res[attr];if(!int(value,0,0xffffffff))fail('限时商市奖励资源超出上限');}
  s.bought[sku]=(s.bought[sku]??0)+1;p.set(KEY,next);const left_times=offer.limit-s.bought[sku];
  p.afterCommit(()=>ctx.session.send(term.type===8?19032:19302,{charge_id:sku,left_times}));return got;
}
