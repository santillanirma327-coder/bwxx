import type {GameContext} from '../types.ts';
import type {GameData} from '../../data/configLoader.ts';
import {parseDescriptors,grantByDesc,type GrantResult} from './rewards.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {labelToAttr} from './attrs.ts';
export class ShuTreasureGiftError extends Error {}
type Offer={sku:number;origin:number;price:number;limit:number;awardId:number};
type Term={id:number;activityId:number;start:number;end:number;offer:Offer};
type TermSave={start:number;end:number;bought:Record<string,number>};
type Save={version:1;terms:Record<string,TermSave>};
const KEY='shuTreasureGift';
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const int=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=(message:string):never=>{throw new ShuTreasureGiftError(message);};
function catalog(data:GameData):Term[]{
  const ids=new Set<number>();
  // Fifteen earlier digging-only terms have no gift rules. They do not authorize a3804 purchase.
  const terms=data.records<any>('activity_data','2').filter(r=>r.type===35&&r.rules!=='').map(r=>{
    if(!int(r.id,1)||ids.has(r.id)||![3501,3502].includes(r.activity_id)||!int(r.start_time,1)||!int(r.end_time,r.start_time,0x7ffffffe)||r.condition!==''
      ||r.entrance!==''&&!int(r.entrance,1,3)||typeof r.rules!=='string'||!/^\[\{\d+,\d+,\d+,\d+,\d+\}\]$/.test(r.rules)
      ||r.rules2!==''&&(typeof r.rules2!=='string'||!/^\{\d+,\d+,\d+\}$/.test(r.rules2)))fail('寻龙盘礼包活动配置异常');
    ids.add(r.id);const[sku,origin,price,limit,awardId]=r.rules.slice(2,-2).split(',').map(Number),product=data.record<any>('charge_data','product',sku);
    if(sku!==3804||product?.type!==38||product.price!==price||!int(origin,1)||!int(price,1)||!int(limit,1,127)||!int(awardId,1))fail('寻龙盘礼包商品、价格或限购配置异常');
    const metadata=r.rules2===''?[0,0,0]:r.rules2.slice(1,-1).split(',').map(Number);if(metadata.length!==3||metadata.some((v:number)=>!int(v)))fail('寻龙盘礼包展示配置异常');
    return{id:r.id,activityId:r.activity_id,start:r.start_time,end:r.end_time,offer:{sku,origin,price,limit,awardId}};
  }).sort((a,b)=>a.start-b.start);
  for(let i=1;i<terms.length;i++)if(terms[i].start<=terms[i-1].end)fail('寻龙盘礼包期次重叠');
  return terms;
}
function award(data:GameData,o:Offer):Record<string,unknown>{
  const raw=data.record<any>('activity_data','3',o.awardId)?.award,ds=parseDescriptors(raw);
  if(!object(raw)||!ds.length||ds.length!==Object.keys(raw).length||ds.some(d=>d.type!=='gain'||d.label!=='item'||!int(d.base_id,1)||!int(d.num,1)||!data.record('item_data','get_data',d.base_id)))fail('寻龙盘礼包奖励配置异常');return raw;
}
function assertSave(value:unknown,terms:Term[]):asserts value is Save|undefined{
  if(value===undefined)return;if(!object(value)||value.version!==1||!object(value.terms))fail('寻龙盘礼包存档异常，请联系管理员修复');
  for(const[key,s]of Object.entries(value.terms)){const t=terms.find(t=>String(t.id)===key);if(!t||!object(s)||s.start!==t.start||s.end!==t.end||!object(s.bought))fail('寻龙盘礼包期次存档异常');for(const[sku,count]of Object.entries(s.bought))if(sku!=='3804'||!int(count,0,t.offer.limit))fail('寻龙盘礼包购买次数异常');}
}
function read(ctx:GameContext,terms:Term[]):Save|undefined{
  const p=ctx.session.player!,repo=ctx.world.deps.repo,durable=repo.loadModule<unknown>(p.rid,KEY,undefined);if(durable===undefined&&repo.listModules(p.rid).includes(KEY))fail('寻龙盘礼包持久存档无法读取');assertSave(durable,terms);const pending=p.peek<unknown>(KEY);assertSave(pending,terms);const merged=structuredClone(pending===undefined?durable:pending);
  if(merged&&durable)for(const[key,old]of Object.entries(durable.terms)){const current=merged.terms[key]??=structuredClone(old);for(const[sku,count]of Object.entries(old.bought))current.bought[sku]=Math.max(current.bought[sku]??0,count);}return merged;
}
function prepare(ctx:GameContext){
  const terms=catalog(ctx.world.deps.data),save=read(ctx,terms),now=ctx.world.now();if(!int(now,1)||!int(ctx.session.player!.lev,1,32767))fail('寻龙盘礼包时间或等级异常');if(save&&Object.values(save.terms).some(t=>t.start>now))fail('寻龙盘礼包服务器日期早于已有购买记录');const active=terms.filter(t=>now>=t.start&&now<=t.end);if(active.length>1)fail('寻龙盘礼包期次不唯一');if(active[0])award(ctx.world.deps.data,active[0].offer);return{save,term:active[0]};
}
export function bindShuTreasureGift(ctx:GameContext):void{
  const data=ctx.world.deps.data;ctx.world.deps.repo.setModuleValidator(KEY,(value,previous)=>{const terms=catalog(data);assertSave(value,terms);assertSave(previous,terms);if(previous)for(const[key,old]of Object.entries(previous.terms))for(const[sku,count]of Object.entries(old.bought))if((value?.terms[key]?.bought[sku]??0)<count)fail('寻龙盘礼包保存不能减少已有购买次数');});
}
export function closedShuTreasureGift(){return{charge_id:0,close_time:0,record_id:0,cost_price:0,sell_price:0,had_buy:0,total_buy:0,award_list:[]};}
export function shuTreasureGiftPayload(ctx:GameContext){
  const{save,term}=prepare(ctx);if(!term)return closedShuTreasureGift();const o=term.offer;
  // Original static demonstration records are absent; never resolve them as dynamic player records.
  return{charge_id:o.sku,close_time:term.end+1,record_id:0,cost_price:o.origin,sell_price:o.price,had_buy:save?.terms[term.id]?.bought[o.sku]??0,total_buy:o.limit,award_list:parseDescriptors(award(ctx.world.deps.data,o)).map(d=>({item_id:d.base_id,num:d.num}))};
}
export function validateShuTreasureGift(ctx:GameContext,sku:number,quantity=1){
  bindShuTreasureGift(ctx);const plan=prepare(ctx),term=plan.term;if(sku!==3804||!term)fail('寻龙盘礼包商品未开放或已过期');const count=plan.save?.terms[term.id]?.bought[sku]??0;if(!int(quantity,1)||!int(count+quantity,1,term.offer.limit))fail('寻龙盘礼包商品已达购买上限');assertEconomicState(ctx,['wallet','bag','recharge']);return{...plan,term};
}
/** Recharge owns the upfront1280 gold payment and enclosing atomic Player transaction. */
export function deliverShuTreasureGift(ctx:GameContext,sku:number):GrantResult{
  const{term,save}=validateShuTreasureGift(ctx,sku),p=ctx.session.player!,next:Save=save??{version:1,terms:{}},s=next.terms[term.id]??={start:term.start,end:term.end,bought:{}};const got=grantByDesc(p,award(ctx.world.deps.data,term.offer));assertEconomicState(ctx,['wallet','bag']);for(const asset of got.assets){const attr=labelToAttr(asset.label),value=attr===undefined?undefined:p.peek<any>('wallet')?.res[attr];if(!int(value,0,0xffffffff))fail('寻龙盘礼包奖励资源超出上限');}s.bought[sku]=(s.bought[sku]??0)+1;p.set(KEY,next);const payload=shuTreasureGiftPayload(ctx);p.afterCommit(()=>ctx.session.send(19233,payload));return got;
}
