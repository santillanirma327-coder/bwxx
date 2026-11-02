import type {GameContext} from '../types.ts';
import type {Player} from '../player.ts';
import {grantByDesc, parseDescriptors, pushGainPopup, type GrantResult} from './rewards.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {getRes} from './wallet.ts';
import {RES_ATTR} from './attrs.ts';

export class MazeOrderError extends Error {}
export interface MazeOrderSave {exp:number; awards:number[]; term_id?:number; end_time?:number; is_adv?:number; adv_awards?:number[]}
type Row=Record<string,any>;
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const bound=new WeakSet<Player>();
const int=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const fail=(message:string):never=>{throw new MazeOrderError(message);};
function list(v:unknown):boolean {return Array.isArray(v)&&v.every(n=>int(n)&&n<=2147483647)&&new Set(v).size===v.length;}
/** Pure guard also protects saveAll from replacing unreadable SQL with warm cache. */
export function assertMazeOrderContainer(raw:unknown):void {
  if(raw===undefined)return;
  if(!object(raw)||!int(raw.reset_time))fail('秘境持久存档异常，请修复后重试');
  if(raw.zl===undefined)return;
  const z=raw.zl;
  if(!object(z)||!int(z.exp)||z.exp>0xffffffff||!list(z.awards)
    ||z.term_id!==undefined&&(!int(z.term_id)||z.term_id===0)
    ||z.end_time!==undefined&&(!int(z.end_time)||z.end_time===0||z.end_time>0xffffffff)
    ||z.is_adv!==undefined&&z.is_adv!==0&&z.is_adv!==1
    ||z.adv_awards!==undefined&&!list(z.adv_awards)
    ||z.end_time!==undefined&&z.term_id===undefined
    ||z.is_adv===1&&(!z.term_id||!z.end_time)
    ||z.is_adv!==1&&Array.isArray(z.adv_awards)&&z.adv_awards.length)fail('秘境战令存档异常，请修复后重试');
}
export function assertMazeOrderStorage(ctx:GameContext,player=ctx.session.player!):void {
  const repo=ctx.world.deps.repo;repo.setModuleValidator('maze',assertMazeOrderContainer);
  const sql=repo.loadModule<unknown>(player.rid,'maze',undefined);
  if(sql===undefined&&repo.listModules(player.rid).includes('maze'))fail('秘境持久存档无法读取');
  assertMazeOrderContainer(sql);assertMazeOrderContainer(player.read('maze'));
}
function gains(ctx:GameContext,raw:unknown) {
  const ds=parseDescriptors(raw);
  if(!object(raw)||!ds.length||Object.keys(raw).length!==ds.length||ds.some(d=>d.type!=='gain'||d.label!=='item'
    ||!int(d.base_id)||d.base_id===0||d.base_id>2147483647||!int(d.num)||d.num===0||d.num>2147483647
    ||!ctx.world.deps.data.record('item_data','get_data',d.base_id)))fail('秘境战令奖励配置异常');
  return ds;
}
function config(ctx:GameContext) {
  const data=ctx.world.deps.data,terms=data.records<Row>('maze_order_data','order_days').sort((a,b)=>a.term_id-b.term_id);
  const product=data.record<Row>('charge_data','product',1304),level=data.record<Row>('maze_data','maze_data','worder_cond')?.val;
  if(!int(level)||level===0||!terms.length||!product||product.type!==22||!int(product.price)||product.price===0
    ||product.gold!==product.price*10||product.gift!==0)fail('秘境凭证商品配置异常');
  const seen=new Set<number>();const rows=data.records<Row>('maze_order_data','order_award');
  for(const t of terms){
    if(!int(t.term_id)||t.term_id===0||seen.has(t.term_id)||!int(t.days)||t.days===0||t.days>1000||t.charge_id!==1304)fail('秘境凭证周期配置异常');
    seen.add(t.term_id);const awards=rows.filter(r=>r.term_id===t.term_id),values=new Set<number>();
    // charge_data.gold and gift_award describe the same immediate rebate, as for the jade-mine credential.
    if(gains(ctx,t.gift_award).filter(d=>d.base_id===2).reduce((n,d)=>n+d.num!,0)!==product.gold)fail('秘境凭证返还元宝配置不一致');
    if(!awards.length)fail('秘境战令奖励档位缺失');
    for(const r of awards){if(!int(r.value)||r.value>2147483647||values.has(r.value))fail('秘境战令奖励档位异常');values.add(r.value);gains(ctx,r.award);gains(ctx,r.award2);}
  }
  if(rows.some(r=>!seen.has(r.term_id)))fail('秘境战令奖励周期异常');
  return {terms,rows,level};
}
/** Fixed original deadlines: advance through configured terms, then repeat the final45-day term. */
export function projectMazeOrder(ctx:GameContext,old:MazeOrderSave|undefined,level:number):MazeOrderSave {
  const c=config(ctx),now=ctx.world.now();if(!int(now)||now===0||now>0xffffffff)fail('秘境战令服务器时间异常');
  let z=structuredClone(old??{exp:0,awards:[]});
  assertMazeOrderContainer({reset_time:0,zl:z});
  if(level<c.level)return z;
  let index=z.term_id===undefined?0:c.terms.findIndex(t=>t.term_id===z.term_id);
  if(index<0)fail('秘境战令原周期配置缺失');
  const oldValues=c.rows.filter(r=>r.term_id===c.terms[index].term_id).map(r=>r.value);
  if([...z.awards,...(z.adv_awards??[])].some(v=>!oldValues.includes(v)))fail('秘境战令原领奖档位与周期不匹配');
  if(!z.end_time)z.end_time=now+c.terms[index].days*86400;
  z.term_id=c.terms[index].term_id;z.is_adv??=0;z.adv_awards??=[];
  if(now<z.end_time-c.terms[index].days*86400)fail('秘境战令服务器时间早于本期起点');
  while(now>=z.end_time&&index<c.terms.length-1){index++;z={term_id:c.terms[index].term_id,end_time:z.end_time+c.terms[index].days*86400,exp:0,awards:[],is_adv:0,adv_awards:[]};}
  if(now>=z.end_time){const period=c.terms[index].days*86400;z={term_id:c.terms[index].term_id,end_time:z.end_time+(Math.floor((now-z.end_time)/period)+1)*period,exp:0,awards:[],is_adv:0,adv_awards:[]};}
  if(!int(z.end_time)||z.end_time>0xffffffff)fail('秘境战令期限超出范围');
  const available=c.rows.filter(r=>r.term_id===z.term_id).map(r=>r.value);
  if([...z.awards,...z.adv_awards!].some(v=>!available.includes(v)))fail('秘境战令领奖档位与周期不匹配');
  return z;
}
function snapshot(ctx:GameContext) {
  assertMazeOrderStorage(ctx);const p=ctx.session.player!,container=structuredClone(p.read<Row>('maze')??{reset_time:0});
  const z=projectMazeOrder(ctx,container.zl,p.lev),changed=JSON.stringify(z)!==JSON.stringify(container.zl);container.zl=z;
  return {container,z,changed};
}
/** Caller owns the transaction, including any milestone that first reaches75. */
export function prepareMazeOrder(ctx:GameContext):void {
  const p=ctx.session.player!;if(!bound.has(p)||p.lev<config(ctx).level)return;
  const s=snapshot(ctx);if(s.changed)p.set('maze',s.container);
}
export function ensureMazeOrder(ctx:GameContext):void {
  const p=ctx.session.player!;bound.add(p);assertMazeOrderStorage(ctx);if(p.lev<config(ctx).level)return;
  const s=snapshot(ctx);if(s.changed)p.commitMutation(()=>p.set('maze',s.container));
}
/** Real event handlers call inside their own settlement transaction. Exploration reads never roll paid rights. */
export function recordMazeOrderExperience(ctx:GameContext,old:MazeOrderSave,amount:number):MazeOrderSave {
  assertMazeOrderStorage(ctx);if(!int(amount)||amount===0)fail('秘境战令经验来源异常');
  const z=projectMazeOrder(ctx,old,ctx.session.player!.lev);
  if(!Number.isSafeInteger(z.exp+amount)||z.exp+amount>0xffffffff)fail('秘境战令经验超出范围');
  z.exp+=amount;return z;
}
export function mazeOrderPayload(ctx:GameContext) {
  const {z}=snapshot(ctx),c=config(ctx),open=ctx.session.player!.lev>=c.level&&!!z.end_time;
  return {id:open?z.term_id!:0,end_time:open?z.end_time!:0,status:open?1:0,exp:z.exp,is_adv:open?z.is_adv??0:0,
    count_award:open?c.rows.filter(r=>r.term_id===z.term_id).sort((a,b)=>a.value-b.value).map(r=>({exp:r.value,is_reward:z.awards.includes(r.value)?1:0,is_adv_reward:z.adv_awards?.includes(r.value)?1:0})):[]};
}
export function validateMazeOrderPurchase(ctx:GameContext,productId:number,quantity=1):void {
  const c=config(ctx),s=snapshot(ctx),p=ctx.session.player!;
  if(productId!==1304||quantity!==1||p.lev<c.level||!p.read<Row>('maze')?.zl?.end_time)fail('75级开启秘境凭证，每期只能购买一次');
  if(s.z.is_adv===1)fail('本期秘境凭证已激活');
  assertEconomicState(ctx,['wallet','bag','recharge']);
}
export function purchaseMazeOrder(ctx:GameContext):GrantResult {
  validateMazeOrderPurchase(ctx,1304);const s=snapshot(ctx),p=ctx.session.player!,row=config(ctx).terms.find(r=>r.term_id===s.z.term_id)!;
  const got=grantByDesc(p,gains(ctx,row.gift_award).filter(d=>d.base_id!==2));s.z.is_adv=1;p.set('maze',s.container);
  p.afterCommit(()=>ctx.session.send(20230,mazeOrderPayload(ctx)));return got;
}
export function claimMazeOrder(ctx:GameContext,value:number):void {
  const p=ctx.session.player!,s=snapshot(ctx),c=config(ctx),z=s.z;
  if(p.lev<c.level||!int(value)||value>2147483647)fail('秘境战令尚未开放或奖励档位无效');
  const row=c.rows.find(r=>r.term_id===z.term_id&&r.value===value);if(!row)fail('秘境战令奖励不存在');
  if(z.exp<value)fail('战令经验不足');
  const normal=!z.awards.includes(value),advanced=z.is_adv===1&&!z.adv_awards!.includes(value);
  if(!normal&&!advanced)fail('奖励已领取');
  assertEconomicState(ctx,['wallet','bag']);
  const ds=[...(normal?gains(ctx,row.award):[]),...(advanced?gains(ctx,row.award2):[])],got=grantByDesc(p,ds);
  if(getRes(p,RES_ATTR.gold)>0xffffffff)fail('秘境战令奖励元宝超出上限');
  if(normal)z.awards.push(value);if(advanced)z.adv_awards!.push(value);p.set('maze',s.container);
  // A milestone may award the same item on both lanes; show its complete total once.
  const items=new Map<number,number>(),assets=new Map<string,number>();
  for(const item of got.items)items.set(item.base_id,(items.get(item.base_id)??0)+item.num);
  for(const asset of got.assets)assets.set(asset.label,(assets.get(asset.label)??0)+asset.num);
  const notice={items:[...items].map(([base_id,num])=>({base_id,num})),assets:[...assets].map(([label,num])=>({label,num}))};
  p.afterCommit(()=>{pushGainPopup(ctx.session,notice);ctx.session.send(20231,{exp_award:mazeOrderPayload(ctx).count_award});});
}
