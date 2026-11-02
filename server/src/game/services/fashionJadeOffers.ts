import type {GameContext} from '../types.ts';
import type {GameData} from '../../data/configLoader.ts';
import {parseDescriptors,grantByDesc,type GrantResult} from './rewards.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {labelToAttr} from './attrs.ts';

export class FashionJadeOfferError extends Error {}
type Offer={sku:number;origin:number;price:number;limit:number;awardId:number};
type Term={type:number;id:number;activityId:number;name:string;start:number;end:number;entrance:number;level:number;hero:number;skin:number;replay:number;offer:Offer};
type TermSave={start:number;end:number;bought:Record<string,number>};
type Save={version:1;terms:Record<string,TermSave>};
const KEY='fashionJadeOffers';
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const int=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=(message:string):never=>{throw new FashionJadeOfferError(message);};
function catalog(data:GameData):Term[]{
  const ids=new Set<number>();
  const terms=data.records<any>('activity_data','2').filter(r=>[30,41].includes(r.type)).map(r=>{
    if(!int(r.id,1)||ids.has(r.id)||!(r.type===30?[3001,3002,3003]:[4101]).includes(r.activity_id)||typeof r.name!=='string'||!r.name
      ||!int(r.start_time,1)||!int(r.end_time,r.start_time)||r.end_time===0x7fffffff
      ||r.entrance!==''&&!int(r.entrance,1,3)||r.condition!==''
      ||typeof r.rules!=='string'||!/^\[\{\d+,\d+,\d+,\d+,\d+\}\]$/.test(r.rules)
      ||r.type===41&&r.rules2!==''||r.rules2!==''&&(typeof r.rules2!=='string'||!/^\{\d+,\d+,\d+\}$/.test(r.rules2)))fail('时装玉石礼包活动配置异常');
    ids.add(r.id);const level=r.type===41?125:1;if(!int(level,1,32767))fail('时装玉石礼包开放等级异常');
    const[sku,origin,price,limit,awardId]=r.rules.slice(2,-2).split(',').map(Number),product=data.record<any>('charge_data','product',sku);
    if(sku!==(r.type===30?1701:2301)||!product||product.type!==(r.type===30?18:23)||product.price!==price||!int(origin,1,32767)||!int(price,1,32767)||!int(limit,1,32767)||!int(awardId,1))fail('时装玉石礼包商品、价格或限购配置异常');
    const[hero,skin,replay]=r.rules2===''?[0,0,0]:r.rules2.slice(1,-1).split(',').map(Number);
    if(!int(hero)||!int(skin,0,127)||!int(replay))fail('时装玉石礼包展示配置异常');
    return{type:r.type,id:r.id,activityId:r.activity_id,name:r.name,start:r.start_time,end:r.end_time,entrance:r.entrance===''?1:r.entrance,level,hero,skin,replay,offer:{sku,origin,price,limit,awardId}};
  }).sort((a,b)=>a.start-b.start);
  for(let i=0;i<terms.length;i++)for(let j=i+1;j<terms.length&&terms[j].start<=terms[i].end;j++)
    if(terms[i].activityId===terms[j].activityId||terms[i].offer.sku===terms[j].offer.sku)fail('时装玉石礼包活动或商品期次重叠');
  return terms;
}
function award(data:GameData,o:Offer):Record<string,unknown>{
  const raw=data.record<any>('activity_data','3',o.awardId)?.award,ds=parseDescriptors(raw);
  if(!object(raw)||!ds.length||ds.length!==Object.keys(raw).length||ds.some(d=>d.type!=='gain'||d.label!=='item'||!int(d.base_id,1)||!int(d.num,1)||!data.record('item_data','get_data',d.base_id)))fail('时装玉石礼包奖励配置异常');
  return raw;
}
function assertSave(value:unknown,terms:Term[]):asserts value is Save|undefined{
  if(value===undefined)return;
  if(!object(value)||value.version!==1||!object(value.terms))fail('时装玉石礼包存档异常，请联系管理员修复');
  for(const[key,s]of Object.entries(value.terms)){
    const t=terms.find(t=>String(t.id)===key);if(!t||!object(s)||s.start!==t.start||s.end!==t.end||!object(s.bought))fail('时装玉石礼包期次存档异常');
    for(const[sku,count]of Object.entries(s.bought))if(String(t.offer.sku)!==sku||!int(count,0,t.offer.limit))fail('时装玉石礼包购买次数异常');
  }
}
function read(ctx:GameContext,terms:Term[]):Save|undefined{
  const p=ctx.session.player!,repo=ctx.world.deps.repo,durable=repo.loadModule<unknown>(p.rid,KEY,undefined);
  if(durable===undefined&&repo.listModules(p.rid).includes(KEY))fail('时装玉石礼包持久存档无法读取');
  assertSave(durable,terms);const pending=p.peek<unknown>(KEY);assertSave(pending,terms);
  const merged=structuredClone(pending===undefined?durable:pending);
  if(merged&&durable)for(const[key,old]of Object.entries(durable.terms)){
    const current=merged.terms[key]??=structuredClone(old);for(const[sku,count]of Object.entries(old.bought))current.bought[sku]=Math.max(current.bought[sku]??0,count);
  }
  return merged;
}
function prepare(ctx:GameContext){
  const terms=catalog(ctx.world.deps.data),save=read(ctx,terms),now=ctx.world.now(),level=ctx.session.player!.lev;
  if(!int(now,1)||!int(level,1,32767))fail('时装玉石礼包时间或角色等级异常');
  if(save&&Object.values(save.terms).some(t=>t.start>now))fail('时装玉石礼包服务器日期早于已有购买记录');
  const active=terms.filter(t=>now>=t.start&&now<=t.end);for(const t of active)award(ctx.world.deps.data,t.offer);return{terms,save,active,level};
}
export function bindFashionJadeOffers(ctx:GameContext):void{
  const data=ctx.world.deps.data;ctx.world.deps.repo.setModuleValidator(KEY,(value,previous)=>{
    const terms=catalog(data);assertSave(value,terms);assertSave(previous,terms);
    if(previous)for(const[key,old]of Object.entries(previous.terms))for(const[sku,count]of Object.entries(old.bought))
      if((value?.terms[key]?.bought[sku]??0)<count)fail('时装玉石礼包保存不能减少已有购买次数');
  });
}
export function fashionJadeActivityEntries(ctx:GameContext){
  try{const{active,level}=prepare(ctx);return active.filter(t=>level>=t.level).map(t=>({activity_id:t.activityId,start_time:t.start,end_time:t.end,close_time:t.end+1,status:1,entrance:t.entrance}));}
  catch(error){ctx.world.log.error('时装玉石礼包活动目录拒绝: '+String(error));return[];}
}
export function fashionJadePayload(ctx:GameContext,activityId:number,type:number){
  const{active,save,level}=prepare(ctx),term=active.find(t=>t.type===type&&t.activityId===activityId&&level>=t.level);
  return{activity_id:activityId,start_time:term?.start??0,end_time:term?.end??0,status:term?1:0,unique_id:term?.id??0,entrance:term?.entrance??1,...(type===41?{gift_name:term?.name??''}:{hero_base_id:term?.hero??0,skid_id:term?.skin??0,record_id:0}),
    // The original static demonstration records are absent. Never alias their IDs to live player battle records.
    list:term?[{charge_id:term.offer.sku,origin:term.offer.origin,price:term.offer.price,limit:term.offer.limit,buy_times:save?.terms[term.id]?.bought[term.offer.sku]??0,
      items:parseDescriptors(award(ctx.world.deps.data,term.offer)).map(d=>({base_id:d.base_id,quantity:d.num}))}]:[]};
}
export function validateFashionJadePurchase(ctx:GameContext,sku:number,quantity=1){
  bindFashionJadeOffers(ctx);const plan=prepare(ctx),matches=plan.active.filter(t=>t.offer.sku===sku);if(matches.length!==1)fail('时装玉石礼包商品未开放、已过期或期次不唯一');
  const term=matches[0],offer=term.offer;if(plan.level<term.level)fail('未达到时装玉石礼包开放等级');
  const count=plan.save?.terms[term.id]?.bought[sku]??0;if(!int(quantity,1)||!int(count+quantity,1,offer.limit))fail('时装玉石礼包商品已达购买上限');
  assertEconomicState(ctx,['wallet','bag','recharge']);return{...plan,term,offer};
}
/** Recharge owns the full upfront gold debit and atomic Player transaction. */
export function deliverFashionJadeOffer(ctx:GameContext,sku:number):GrantResult{
  const{term,offer,save}=validateFashionJadePurchase(ctx,sku),p=ctx.session.player!,next:Save=save??{version:1,terms:{}},s=next.terms[term.id]??={start:term.start,end:term.end,bought:{}};
  const got=grantByDesc(p,award(ctx.world.deps.data,offer));assertEconomicState(ctx,['wallet','bag']);
  for(const asset of got.assets){const attr=labelToAttr(asset.label),value=attr===undefined?undefined:p.peek<any>('wallet')?.res[attr];if(!int(value,0,0xffffffff))fail('时装玉石礼包奖励资源超出上限');}
  s.bought[sku]=(s.bought[sku]??0)+1;p.set(KEY,next);
  const buyTimes=s.bought[sku];p.afterCommit(()=>ctx.session.send(term.type===30?19084:19092,{res:1,msg:'',charge_id:sku,buy_times:buyTimes,...(term.type===30?{activity_id:term.activityId}:{})}));return got;
}
