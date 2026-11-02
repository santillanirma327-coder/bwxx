import type {GameContext} from '../types.ts';
import type {GameData} from '../../data/configLoader.ts';
import {parseDescriptors,grantByDesc,type GrantResult} from './rewards.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {labelToAttr} from './attrs.ts';

export class ArtifactOfferError extends Error {}
type Offer={sku:number;origin:number;price:number;limit:number;awardId:number};
type Term={id:number;activityId:number;name:string;start:number;end:number;entrance:number;offer:Offer};
type TermSave={start:number;end:number;bought:Record<string,number>};
type Save={version:1;terms:Record<string,TermSave>};
const KEY='artifactOffers',MIN_LEVEL=80;
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const int=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=(message:string):never=>{throw new ArtifactOfferError(message);};
function catalog(data:GameData):Term[]{
  const ids=new Set<number>();
  const terms=data.records<any>('activity_data','2').filter(r=>r.type===26).map(r=>{
    if(!int(r.id,1)||ids.has(r.id)||!int(r.activity_id,2601,2604)||typeof r.name!=='string'||!r.name
      ||!int(r.start_time,1)||!int(r.end_time,r.start_time)||r.end_time===0x7fffffff
      ||r.entrance!==''&&!int(r.entrance,1,3)||r.condition!==''||r.rules2!==''
      ||typeof r.rules!=='string'||!/^\[\{\d+,\d+,\d+,\d+,\d+\}\]$/.test(r.rules))fail('神器特惠活动配置异常');
    ids.add(r.id);const[sku,origin,price,limit,awardId]=r.rules.slice(2,-2).split(',').map(Number),product=data.record<any>('charge_data','product',sku);
    // Historical328 and later128 are both original prices. The selected term owns payment, not today's charge_data price.
    if(sku!==1501||!product||product.type!==15||!int(product.price,1,32767)||!int(origin,1,32767)||!int(price,1,32767)||!int(limit,1,32767)||!int(awardId,1))fail('神器特惠商品、价格或限购配置异常');
    return{id:r.id,activityId:r.activity_id,name:r.name,start:r.start_time,end:r.end_time,entrance:r.entrance===''?1:r.entrance,offer:{sku,origin,price,limit,awardId}};
  }).sort((a,b)=>a.start-b.start);
  for(let i=0;i<terms.length;i++)for(let j=i+1;j<terms.length&&terms[j].start<=terms[i].end;j++)
    if(terms[i].activityId===terms[j].activityId||terms[i].offer.sku===terms[j].offer.sku)fail('神器特惠活动或商品期次重叠');
  return terms;
}
function award(data:GameData,o:Offer):Record<string,unknown>{
  const raw=data.record<any>('activity_data','3',o.awardId)?.award,ds=parseDescriptors(raw);
  if(!object(raw)||!ds.length||ds.length!==Object.keys(raw).length||ds.some(d=>d.type!=='gain'||d.label!=='item'||!int(d.base_id,1)||!int(d.num,1)||!data.record('item_data','get_data',d.base_id)))fail('神器特惠奖励配置异常');
  return raw;
}
function assertSave(value:unknown,terms:Term[]):asserts value is Save|undefined{
  if(value===undefined)return;
  if(!object(value)||value.version!==1||!object(value.terms))fail('神器特惠存档异常，请联系管理员修复');
  for(const[key,s]of Object.entries(value.terms)){
    const t=terms.find(t=>String(t.id)===key);if(!t||!object(s)||s.start!==t.start||s.end!==t.end||!object(s.bought))fail('神器特惠期次存档异常');
    for(const[sku,count]of Object.entries(s.bought))if(String(t.offer.sku)!==sku||!int(count,0,t.offer.limit))fail('神器特惠购买次数异常');
  }
}
function read(ctx:GameContext,terms:Term[]):Save|undefined{
  const p=ctx.session.player!,repo=ctx.world.deps.repo,durable=repo.loadModule<unknown>(p.rid,KEY,undefined);
  if(durable===undefined&&repo.listModules(p.rid).includes(KEY))fail('神器特惠持久存档无法读取');
  assertSave(durable,terms);const pending=p.peek<unknown>(KEY);assertSave(pending,terms);
  const merged=structuredClone(pending===undefined?durable:pending);
  if(merged&&durable)for(const[key,old]of Object.entries(durable.terms)){
    const current=merged.terms[key]??=structuredClone(old);for(const[sku,count]of Object.entries(old.bought))current.bought[sku]=Math.max(current.bought[sku]??0,count);
  }
  return merged;
}
function prepare(ctx:GameContext){
  const terms=catalog(ctx.world.deps.data),save=read(ctx,terms),now=ctx.world.now(),level=ctx.session.player!.lev;
  if(!int(now,1)||!int(level,1,32767))fail('神器特惠时间或角色等级异常');
  if(save&&Object.values(save.terms).some(t=>t.start>now))fail('神器特惠服务器日期早于已有购买记录');
  const active=terms.filter(t=>now>=t.start&&now<=t.end);for(const t of active)award(ctx.world.deps.data,t.offer);return{terms,save,active,level};
}
export function bindArtifactOffers(ctx:GameContext):void{
  const data=ctx.world.deps.data;ctx.world.deps.repo.setModuleValidator(KEY,(value,previous)=>{
    const terms=catalog(data);assertSave(value,terms);assertSave(previous,terms);
    if(previous)for(const[key,old]of Object.entries(previous.terms))for(const[sku,count]of Object.entries(old.bought))
      if((value?.terms[key]?.bought[sku]??0)<count)fail('神器特惠保存不能减少已有购买次数');
  });
}
export function artifactOfferActivityEntries(ctx:GameContext){
  try{const{active,level}=prepare(ctx);return level<MIN_LEVEL?[]:active.map(t=>({activity_id:t.activityId,start_time:t.start,end_time:t.end,close_time:t.end+1,status:1,entrance:t.entrance}));}
  catch(error){ctx.world.log.error('神器特惠活动目录拒绝: '+String(error));return[];}
}
export function artifactOfferPayload(ctx:GameContext,activityId:number){
  const{active,save,level}=prepare(ctx),term=level>=MIN_LEVEL?active.find(t=>t.activityId===activityId):undefined;
  return{activity_id:activityId,start_time:term?.start??0,end_time:term?.end??0,status:term?1:0,unique_id:term?.id??0,entrance:term?.entrance??1,gift_name:term?.name??'',
    list:term?[{charge_id:term.offer.sku,origin:term.offer.origin,price:term.offer.price,limit:term.offer.limit,buy_times:save?.terms[term.id]?.bought[term.offer.sku]??0,
      items:parseDescriptors(award(ctx.world.deps.data,term.offer)).map(d=>({base_id:d.base_id,quantity:d.num}))}]:[]};
}
export function validateArtifactOfferPurchase(ctx:GameContext,sku:number,quantity=1){
  bindArtifactOffers(ctx);const plan=prepare(ctx),matches=plan.active.filter(t=>t.offer.sku===sku);if(matches.length!==1)fail('神器特惠商品未开放、已过期或期次不唯一');
  const term=matches[0],offer=term.offer;if(plan.level<MIN_LEVEL)fail('未达到神器特惠80级开放等级');
  const count=plan.save?.terms[term.id]?.bought[sku]??0;if(!int(quantity,1)||!int(count+quantity,1,offer.limit))fail('神器特惠商品已达购买上限');
  assertEconomicState(ctx,['wallet','bag','recharge']);return{...plan,term,offer};
}
/** Recharge resolves this exact term's price before its upfront debit; all changes share that Player transaction. */
export function deliverArtifactOffer(ctx:GameContext,sku:number):GrantResult{
  const{term,offer,save}=validateArtifactOfferPurchase(ctx,sku),p=ctx.session.player!,next:Save=save??{version:1,terms:{}},s=next.terms[term.id]??={start:term.start,end:term.end,bought:{}};
  const got=grantByDesc(p,award(ctx.world.deps.data,offer));assertEconomicState(ctx,['wallet','bag']);
  for(const asset of got.assets){const attr=labelToAttr(asset.label),value=attr===undefined?undefined:p.peek<any>('wallet')?.res[attr];if(!int(value,0,0xffffffff))fail('神器特惠奖励资源超出上限');}
  s.bought[sku]=(s.bought[sku]??0)+1;p.set(KEY,next);
  const buyTimes=s.bought[sku];p.afterCommit(()=>ctx.session.send(19077,{res:1,msg:'',charge_id:sku,buy_times:buyTimes}));return got;
}
