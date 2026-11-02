import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createModules} from '../src/game/modules/index.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {RES_ATTR,resourceLabelOfItem,labelToAttr} from '../src/game/services/attrs.ts';
import {encodeFrame} from '../src/net/codec.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config'),schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));
const terms=data.records<any>('activity_data','2').filter(r=>r.type===10).sort((a,b)=>a.start_time-b.start_time);
const offer=(t:any)=>{const[sku,origin,price,limit,awardId]=t.rules.slice(2,-2).split(',').map(Number);return{sku,origin,price,limit,awardId};};
const products=data.records<any>('charge_data','product').filter(r=>r.type===14);
function fixture(t:TestContext,term=terms[0]){
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=term.start_time;
  const a=repo.findOrCreateAccount({account:'limited-offer',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'限时好礼',lev:200,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('wallet',{res:{[RES_ATTR.gold]:100000},metadata:{keep:'wallet'}});p.set('bag',{items:[],next_id:1000,metadata:{keep:'bag'}});p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});
  const packets:any[]=[],handlers=new Map<number,Function>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){},modules:[]};
  const session:any={player:p,world,send:(cmd:number,value:any)=>{encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({cmd,value:structuredClone(value)});}},ctx=(cmd=0,args={})=>({world,session,cmd,data:args,reply:session.send});
  const modules=createModules();for(const m of modules)m.register({on:(cmd,fn)=>handlers.set(cmd,fn)});
  for(const name of ['welfare','recharge','limitedOfferGifts'])modules.find(m=>m.name===name)?.onEnter?.(ctx());p.flush(true);packets.length=0;
  const call=(cmd:number,args={})=>{packets.length=0;assert.ok(handlers.has(cmd),'real handler '+cmd+' must be registered');handlers.get(cmd)!(ctx(cmd,args));return packets.find(p=>p.cmd===cmd)?.value;};
  const snapshot=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),role:repo.getRole(p.rid),row:structuredClone(p.row),dirty:p.dirtyCount,cache:structuredClone(['wallet','bag','recharge','welfare','limitedOfferGifts','unrelated'].map(k=>[k,p.peek(k)]))});
  return{db,repo,p,world,packets,ctx,call,snapshot,recharge:modules.find(m=>m.name==='recharge') as any,now:(v:number)=>{now=v;},buy:(id:number)=>call(12302,{type:0,reward_id:id}),cold:()=>new Player(repo,repo.getRole(p.rid)!,()=>now)};
}
for(const product of products)test(`limited offer SKU${product.id} original full reward, upfront gold and durable native count`,t=>{
  const term=terms.find(t=>offer(t).sku===product.id)!,o=offer(term),f=fixture(t,term),before=f.snapshot(),gold=getRes(f.p,RES_ATTR.gold),info=f.call(19035,{activity_id:term.activity_id});
  assert.equal(info.status,1);assert.equal(info.unique_id,term.id);assert.equal(info.gift_name,term.name);assert.equal(info.entrance,Number(term.entrance)||1);
  assert.equal(info.list.length,1);assert.deepEqual({...info.list[0],items:undefined},{charge_id:o.sku,origin:o.origin,price:o.price,limit:o.limit,buy_times:0,items:undefined});
  const expected=Object.values<any>(data.record<any>('activity_data','3',o.awardId)!.award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);
  assert.deepEqual([...info.list[0].items].map(d=>({base_id:d.base_id,num:d.quantity})).sort((a,b)=>a.base_id-b.base_id),expected);
  assert.ok(f.call(19002).activity_list.some((r:any)=>r.activity_id===term.activity_id));assert.deepEqual(f.snapshot(),before);assert.equal(f.buy(product.id).res,1);
  assert.deepEqual([...f.packets.find(p=>p.cmd===17021).value.list].sort((a,b)=>a.base_id-b.base_id),expected);
  assert.equal(getRes(f.p,RES_ATTR.gold)-gold,-o.price*10+expected.filter(d=>d.base_id===2).reduce((n,d)=>n+d.num,0));
  assert.deepEqual(f.packets.find(p=>p.cmd===19038)?.value,{res:1,msg:'',charge_id:product.id,buy_times:1,activity_id:term.activity_id});
  assert.deepEqual(f.p.read('recharge'),before.cache.find(([k])=>k==='recharge')![1]);assert.equal(getRes(f.p,RES_ATTR.money),0);assert.equal(getRes(f.p,RES_ATTR.every_day_charge),0);
  assert.equal(f.p.read<any>('limitedOfferGifts').terms[term.id].bought[product.id],1);for(const key of ['wallet','bag','recharge','welfare','limitedOfferGifts'])assert.deepEqual(f.cold().read(key),f.p.read(key));
});
test('pure queries do not create state or flush pending; exact ID and real current dates stay closed',t=>{
  const f=fixture(t);f.p.set('unrelated',{keep:1});const before=f.snapshot();assert.equal(f.call(19035,{activity_id:terms[0].activity_id}).status,1);assert.equal(f.call(19035,{activity_id:2701}).status,0);assert.deepEqual(f.snapshot(),before);
  f.now(1793592000);for(const id of [1001,1002,1003,1004,1005,1006,1007,1008])assert.equal(f.call(19035,{activity_id:id}).status,0);for(const p of products)assert.equal(f.buy(p.id).res,0);assert.deepEqual(f.snapshot(),before);
});
for(const level of [140,175])test(`original whole-event level${level} gates directory, query and payment`,t=>{
  const term=terms.find(t=>Number(t.condition?.lev)===level)!,f=fixture(t,term),o=offer(term);f.p.row.lev=level-1;const before=f.snapshot();
  assert.equal(f.call(19035,{activity_id:term.activity_id}).status,0);assert.equal(f.call(19002).activity_list.some((r:any)=>r.activity_id===term.activity_id),false);assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),before);f.p.row.lev=level;assert.equal(f.buy(o.sku).res,1);
});
test('inclusive boundaries, period quota across midnight and same SKU in a later term',t=>{
  const term=terms.find(t=>offer(t).limit===3)!,o=offer(term),next=terms.find(t=>t.start_time>term.end_time&&offer(t).sku===o.sku)!,f=fixture(t,term);
  f.now(term.start_time-1);const untouched=f.snapshot();assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),untouched);f.now(term.start_time);assert.equal(f.buy(o.sku).res,1);
  f.now(term.start_time+86400);assert.equal(f.call(19035,{activity_id:term.activity_id}).list[0].buy_times,1);f.now(term.end_time);for(let i=1;i<o.limit;i++)assert.equal(f.buy(o.sku).res,1);
  const full=f.snapshot();assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),full);f.now(term.end_time+1);assert.notEqual(f.call(19035,{activity_id:term.activity_id}).unique_id,term.id);
  f.now(next.start_time);assert.equal(f.buy(o.sku).res,1);f.now(term.start_time);const old=f.snapshot();assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),old);
});
test('simultaneous original different activities retain exact SKU ownership and independent counts',t=>{
  const group=terms.map(a=>terms.filter(b=>b.start_time<=a.start_time&&a.start_time<=b.end_time)).find(a=>a.length>=2)!,f=fixture(t,group[0]);f.now(Math.max(...group.map(t=>t.start_time)));
  for(const term of group){const info=f.call(19035,{activity_id:term.activity_id});assert.equal(info.unique_id,term.id);assert.equal(info.list[0].charge_id,offer(term).sku);assert.equal(f.buy(offer(term).sku).res,1);}
  const foreign=products.find(p=>!group.some(t=>offer(t).sku===p.id))!,before=f.snapshot();assert.equal(f.buy(foreign.id).res,0);assert.deepEqual(f.snapshot(),before);
});
test('display metadata retains original hero and skin; unavailable static replay never aliases a player record',t=>{
  const term=terms.find(t=>t.rules2&&t.rules2!=='{405060,1,0}')!,f=fixture(t,term),[hero,skin,replay]=term.rules2.slice(1,-1).split(',').map(Number);assert.ok(replay>0);
  const before=f.snapshot(),info=f.call(19035,{activity_id:term.activity_id});assert.equal(info.hero_base_id,hero);assert.equal(info.skid_id,skin);assert.equal(info.record_id,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.buy(offer(term).sku).res,1);
});
test('full price required before refund reward; bulk and partial SQL failure roll back then retry',t=>{
  const f=fixture(t),o=offer(terms[0]);f.p.read<any>('wallet').res[RES_ATTR.gold]=o.price*10-1;f.p.markDirty('wallet');f.p.flush(true);let before=f.snapshot();assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),before);
  f.p.read<any>('wallet').res[RES_ATTR.gold]=100000;f.p.markDirty('wallet');f.p.flush(true);before=f.snapshot();assert.throws(()=>f.p.commitMutation(()=>f.recharge.deliverProduct(f.ctx(),o.sku,o.limit+1)));assert.deepEqual(f.snapshot(),before);
  f.p.set('unrelated',{keep:2});before=f.snapshot();const save=f.repo.saveModule.bind(f.repo);let n=0;f.repo.saveModule=(...a)=>{save(...a);if(++n===2)throw Error('partial gift SQL');};assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);f.repo.saveModule=save;assert.equal(f.buy(o.sku).res,1);
});
for(const source of ['sql','pending'])for(const bad of [null,[],{version:2,terms:{}},{version:1,terms:[]},{version:1,terms:{bad:{}}}])test(`bad limited gift ${source} ${JSON.stringify(bad)} cannot hide behind cache or save`,t=>{
  const f=fixture(t);assert.equal(f.buy(1401).res,1);if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'limitedOfferGifts');else f.p.set('limitedOfferGifts',bad);f.p.markDirty('limitedOfferGifts');const before=f.snapshot();
  assert.equal(f.call(19035,{activity_id:1001}).status,0);assert.equal(f.call(19002).activity_list.some((r:any)=>r.activity_id===1001),false);assert.equal(f.buy(1401).res,0);assert.deepEqual(f.snapshot(),before);assert.throws(()=>f.p.commitMutation(()=>f.p.set('unrelated',{overwrite:true})));assert.deepEqual(f.snapshot(),before);
});
for(const key of ['wallet','bag','recharge'])for(const source of ['sql','pending'])test(`limited gift bad economic ${key} ${source} rejects without effects`,t=>{
  const f=fixture(t);if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','[]',f.p.rid,key);else f.p.set(key,[]);const before=f.snapshot();assert.equal(f.buy(1401).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
for(const field of ['start','end','sku','count','negative','fraction'])test(`invalid limited gift ${field} durable counter retained`,t=>{
  const f=fixture(t);assert.equal(f.buy(1401).res,1);const s=structuredClone(f.p.read<any>('limitedOfferGifts')),v=s.terms[terms[0].id];if(field==='start')v.start++;if(field==='end')v.end--;if(field==='sku')v.bought[1501]=1;if(field==='count')v.bought[1401]=2;if(field==='negative')v.bought[1401]=-1;if(field==='fraction')v.bought[1401]=0.5;
  f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(s),f.p.rid,'limitedOfferGifts');const before=f.snapshot();assert.equal(f.buy(1401).res,0);assert.deepEqual(f.snapshot(),before);
});
test('malformed durable JSON is retained across query, rejection and background save',t=>{
  const f=fixture(t);assert.equal(f.buy(1401).res,1);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{',f.p.rid,'limitedOfferGifts');f.p.markDirty('limitedOfferGifts');const before=f.snapshot();assert.equal(f.call(19035,{activity_id:1001}).status,0);assert.equal(f.buy(1401).res,0);assert.equal(f.p.flush(true),false);assert.deepEqual(f.snapshot(),before);
});
test('SQL counters dominate stale pending and unrelated/background save cannot reduce a quota',t=>{
  const term=terms.find(t=>offer(t).limit===3)!,f=fixture(t,term),o=offer(term);assert.equal(f.buy(o.sku).res,1);const s=structuredClone(f.p.read<any>('limitedOfferGifts'));s.terms[term.id].bought[o.sku]=2;f.repo.saveModule(f.p.rid,'limitedOfferGifts',s);f.p.markDirty('limitedOfferGifts');let before=f.snapshot();
  assert.throws(()=>f.p.commitMutation(()=>f.p.set('unrelated',{overwrite:true})));assert.equal(f.p.flush(true),false);assert.deepEqual(f.snapshot(),before);f.p.read<any>('limitedOfferGifts').metadata={keep:[1,2]};f.p.read<any>('limitedOfferGifts').terms[term.id].metadata={keep:7};assert.equal(f.buy(o.sku).res,1);
  const cold=f.cold().read<any>('limitedOfferGifts');assert.equal(cold.terms[term.id].bought[o.sku],3);assert.deepEqual(cold.metadata,{keep:[1,2]});assert.deepEqual(cold.terms[term.id].metadata,{keep:7});before=f.snapshot();assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),before);
});
for(const kind of ['reward','price','limit','condition','metadata','duplicateId','overlapSku','overlapId'])test(`invalid limited gift ${kind} configuration rejects transaction and query`,t=>{
  const term=terms[0],f=fixture(t,term),adapter=Object.create(data),o=offer(term);adapter.records=(table:string,sheet:string)=>{const rows=data.records<any>(table,sheet);if(table!=='activity_data'||sheet!=='2')return rows;const row={...term};
    if(kind==='limit')row.rules='[{1401,48,12,0,5}]';if(kind==='condition')row.condition={lev:'bad'};if(kind==='metadata')row.rules2='{1,2,NaN}';
    if(kind==='duplicateId')return[...rows,row];if(kind==='overlapSku')return[...rows,{...row,id:9999001,activity_id:1008}];if(kind==='overlapId')return[...rows,{...row,id:9999001,rules:'[{1402,998,128,1,5}]'}];return rows.map(r=>r.id===term.id?row:r);};
  adapter.record=(table:string,sheet:string,id:number)=>kind==='reward'&&table==='activity_data'&&sheet==='3'&&id===o.awardId?{id,award:{0:{type:'gain',label:'item',base_id:99999999,num:1}}}:kind==='price'&&table==='charge_data'&&sheet==='product'&&id===o.sku?{...data.record<any>(table,sheet,id),price:o.price+1}:data.record(table,sheet,id);
  f.world.deps.data=adapter;const before=f.snapshot();assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.call(19035,{activity_id:term.activity_id}).status,0);assert.deepEqual(f.snapshot(),before);
});
for(const kind of ['resource','item'])test(`limited gift ${kind} reward overflow rolls back every write`,t=>{
  const match=(d:any)=>kind==='resource'?!!resourceLabelOfItem(d.base_id)&&d.base_id!==2:!resourceLabelOfItem(d.base_id),term=terms.find(t=>Object.values<any>(data.record<any>('activity_data','3',offer(t).awardId)!.award).some(match))!,f=fixture(t,term),o=offer(term),d=Object.values<any>(data.record<any>('activity_data','3',o.awardId)!.award).find(match);
  if(kind==='resource'){f.p.read<any>('wallet').res[labelToAttr(resourceLabelOfItem(d.base_id)!)!]=0xffffffff;f.p.markDirty('wallet');}else{f.p.read<any>('bag').items=[{id:999,base_id:d.base_id,num:0xffffffff,bind:1}];f.p.markDirty('bag');}f.p.flush(true);const before=f.snapshot();assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
