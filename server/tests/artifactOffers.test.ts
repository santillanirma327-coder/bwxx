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
const terms=data.records<any>('activity_data','2').filter(r=>r.type===26).sort((a,b)=>a.start_time-b.start_time);
const offer=(t:any)=>{const[sku,origin,price,limit,awardId]=t.rules.slice(2,-2).split(',').map(Number);return{sku,origin,price,limit,awardId};};
function fixture(t:TestContext,term=terms[0]){
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=term.start_time;
  const a=repo.findOrCreateAccount({account:'artifact-offer',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'神器特惠',lev:200,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('wallet',{res:{[RES_ATTR.gold]:100000},metadata:{keep:'wallet'}});p.set('bag',{items:[],next_id:1000,metadata:{keep:'bag'}});p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});
  const packets:any[]=[],handlers=new Map<number,Function>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){},modules:[]};
  const session:any={player:p,world,send:(cmd:number,value:any)=>{encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({cmd,value:structuredClone(value)});}},ctx=(cmd=0,args={})=>({world,session,cmd,data:args,reply:session.send});
  const modules=createModules();for(const m of modules)m.register({on:(cmd,fn)=>handlers.set(cmd,fn)});
  for(const name of ['welfare','recharge','artifactOffers'])modules.find(m=>m.name===name)?.onEnter?.(ctx());p.flush(true);packets.length=0;
  const call=(cmd:number,args={})=>{packets.length=0;assert.ok(handlers.has(cmd),'real handler '+cmd+' must be registered');handlers.get(cmd)!(ctx(cmd,args));return packets.find(p=>p.cmd===cmd)?.value;};
  const snapshot=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),role:repo.getRole(p.rid),row:structuredClone(p.row),dirty:p.dirtyCount,cache:structuredClone(['wallet','bag','recharge','welfare','artifactOffers','unrelated'].map(k=>[k,p.peek(k)]))});
  return{db,repo,p,world,packets,ctx,call,snapshot,recharge:modules.find(m=>m.name==='recharge') as any,now:(v:number)=>{now=v;},buy:()=>call(12302,{type:0,reward_id:1501}),cold:()=>new Player(repo,repo.getRole(p.rid)!,()=>now)};
}
test('source76 terms retain43 historical328 prices and33 current128 prices',()=>{
  assert.equal(terms.length,76);assert.equal(terms.filter(t=>offer(t).price===328).length,43);assert.equal(terms.filter(t=>offer(t).price===128).length,33);assert.equal(data.record<any>('charge_data','product',1501)!.price,128);
});
for(const price of [328,128])test('original '+price+' yuan offer charges exact term gold, full reward, durable count and no cash credit',t=>{
  const term=terms.find(t=>offer(t).price===price)!,o=offer(term),f=fixture(t,term),before=f.snapshot(),info=f.call(19076,{activity_id:term.activity_id});
  assert.equal(info.status,1);assert.equal(info.unique_id,term.id);assert.equal(info.gift_name,term.name);assert.equal(info.entrance,Number(term.entrance)||1);
  assert.deepEqual({...info.list[0],items:undefined},{charge_id:1501,origin:o.origin,price:o.price,limit:o.limit,buy_times:0,items:undefined});
  const expected=Object.values<any>(data.record<any>('activity_data','3',o.awardId)!.award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);
  assert.deepEqual(info.list[0].items.map((d:any)=>({base_id:d.base_id,num:d.quantity})).sort((a:any,b:any)=>a.base_id-b.base_id),expected);
  assert.ok(f.call(19002).activity_list.some((r:any)=>r.activity_id===term.activity_id));assert.deepEqual(f.snapshot(),before);const gold=getRes(f.p,RES_ATTR.gold);assert.equal(f.buy().res,1);
  assert.equal(getRes(f.p,RES_ATTR.gold)-gold,-price*10+expected.filter(d=>d.base_id===2).reduce((n,d)=>n+d.num,0));assert.deepEqual([...f.packets.find(p=>p.cmd===17021).value.list].sort((a,b)=>a.base_id-b.base_id),expected);
  assert.deepEqual(f.packets.find(p=>p.cmd===19077)?.value,{res:1,msg:'',charge_id:1501,buy_times:1});assert.deepEqual(f.p.read('recharge'),before.cache.find(([k])=>k==='recharge')![1]);assert.equal(getRes(f.p,RES_ATTR.money),0);assert.equal(getRes(f.p,RES_ATTR.every_day_charge),0);
  for(const key of ['wallet','bag','recharge','welfare','artifactOffers'])assert.deepEqual(f.cold().read(key),f.p.read(key));
});
test('historical328 requires3280 upfront even with current128 product and refund reward',t=>{
  const f=fixture(t);for(const balance of [1280,3279]){f.p.read<any>('wallet').res[RES_ATTR.gold]=balance;f.p.markDirty('wallet');f.p.flush(true);const before=f.snapshot();assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);assert.match(f.packets[0].value.msg,/3280/);}
  f.p.read<any>('wallet').res[RES_ATTR.gold]=3280;f.p.markDirty('wallet');f.p.flush(true);assert.equal(f.buy().res,1);
});
test('original80 level gates queries, directory and purchase at server',t=>{
  const f=fixture(t);f.p.row.lev=79;const before=f.snapshot();assert.equal(f.call(19076,{activity_id:terms[0].activity_id}).status,0);assert.equal(f.call(19002).activity_list.some((r:any)=>r.activity_id===terms[0].activity_id),false);assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);f.p.row.lev=80;assert.equal(f.buy().res,1);
});
test('queries are pure, wrong IDs and real current date stay closed',t=>{
  const f=fixture(t);f.p.set('unrelated',{keep:1});const before=f.snapshot();assert.equal(f.call(19076,{activity_id:terms[0].activity_id}).status,1);assert.equal(f.call(19076,{activity_id:1001}).status,0);assert.deepEqual(f.snapshot(),before);
  f.now(1793592000);for(const id of [2601,2602,2603,2604])assert.equal(f.call(19076,{activity_id:id}).status,0);assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);
});
test('inclusive original periods, quota survives midnight, later price is resolved anew and clock rollback rejects',t=>{
  const f=fixture(t),first=terms[0];f.now(first.start_time-1);let before=f.snapshot();assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);f.now(first.start_time);assert.equal(f.buy().res,1);before=f.snapshot();assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);
  const next=terms.find(t=>offer(t).limit===3&&t.start_time>first.end_time)!;f.now(next.start_time);assert.equal(f.buy().res,1);f.now(next.start_time+86400);assert.equal(f.call(19076,{activity_id:next.activity_id}).list[0].buy_times,1);f.now(next.end_time);assert.equal(f.buy().res,1);assert.equal(f.buy().res,1);before=f.snapshot();assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);
  f.now(next.end_time+1);assert.notEqual(f.call(19076,{activity_id:next.activity_id}).unique_id,next.id);f.now(first.start_time);before=f.snapshot();assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);
});
test('bulk quantity validates exact term limit and pays exact per-term price',t=>{
  const term=terms.find(t=>offer(t).limit===3)!,f=fixture(t,term),o=offer(term),before=f.snapshot();assert.throws(()=>f.p.commitMutation(()=>f.recharge.deliverProduct(f.ctx(),1501,4)));assert.deepEqual(f.snapshot(),before);
  const gold=getRes(f.p,RES_ATTR.gold),rebate=Object.values<any>(data.record<any>('activity_data','3',o.awardId)!.award).filter(d=>d.base_id===2).reduce((n,d)=>n+d.num,0);f.p.commitMutation(()=>f.recharge.deliverProduct(f.ctx(),1501,3));assert.equal(getRes(f.p,RES_ATTR.gold)-gold,(-o.price*10+rebate)*3);assert.equal(f.cold().read<any>('artifactOffers').terms[term.id].bought[1501],3);
});
test('partial durable failure rolls back price, complete awards, count and packets then allows retry',t=>{
  const f=fixture(t);f.p.set('unrelated',{keep:2});const before=f.snapshot(),save=f.repo.saveModule.bind(f.repo);let n=0;f.repo.saveModule=(...a)=>{save(...a);if(++n===2)throw Error('partial artifact SQL');};assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);f.repo.saveModule=save;assert.equal(f.buy().res,1);
});
for(const source of ['sql','pending'])for(const bad of [null,[],{version:2,terms:{}},{version:1,terms:[]},{version:1,terms:{bad:{}}}])test('bad artifact '+source+' '+JSON.stringify(bad)+' cannot hide behind cache or background save',t=>{
  const f=fixture(t);assert.equal(f.buy().res,1);if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'artifactOffers');else f.p.set('artifactOffers',bad);f.p.markDirty('artifactOffers');const before=f.snapshot();
  assert.equal(f.call(19076,{activity_id:terms[0].activity_id}).status,0);assert.equal(f.call(19002).activity_list.some((r:any)=>r.activity_id===terms[0].activity_id),false);assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);assert.throws(()=>f.p.commitMutation(()=>f.p.set('unrelated',{overwrite:true})));assert.deepEqual(f.snapshot(),before);
});
for(const key of ['wallet','bag','recharge'])for(const source of ['sql','pending'])test('artifact bad '+key+' '+source+' rejects without effects',t=>{
  const f=fixture(t);if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','[]',f.p.rid,key);else f.p.set(key,[]);const before=f.snapshot();assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
for(const field of ['start','end','sku','count','negative','fraction'])test('invalid artifact '+field+' durable counter retained',t=>{
  const f=fixture(t);assert.equal(f.buy().res,1);const s=structuredClone(f.p.read<any>('artifactOffers')),v=s.terms[terms[0].id];if(field==='start')v.start++;if(field==='end')v.end--;if(field==='sku')v.bought[1401]=1;if(field==='count')v.bought[1501]=2;if(field==='negative')v.bought[1501]=-1;if(field==='fraction')v.bought[1501]=0.5;
  f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(s),f.p.rid,'artifactOffers');const before=f.snapshot();assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);
});
test('malformed JSON retained through query, purchase and background save',t=>{
  const f=fixture(t);assert.equal(f.buy().res,1);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{',f.p.rid,'artifactOffers');f.p.markDirty('artifactOffers');const before=f.snapshot();assert.equal(f.call(19076,{activity_id:terms[0].activity_id}).status,0);assert.equal(f.buy().res,0);assert.equal(f.p.flush(true),false);assert.deepEqual(f.snapshot(),before);
});
test('durable quota dominates stale pending, background cannot lower it and metadata survives merge',t=>{
  const term=terms.find(t=>offer(t).limit===3)!,f=fixture(t,term);assert.equal(f.buy().res,1);const s=structuredClone(f.p.read<any>('artifactOffers'));s.terms[term.id].bought[1501]=2;f.repo.saveModule(f.p.rid,'artifactOffers',s);f.p.markDirty('artifactOffers');const before=f.snapshot();assert.throws(()=>f.p.commitMutation(()=>f.p.set('unrelated',{overwrite:true})));assert.equal(f.p.flush(true),false);assert.deepEqual(f.snapshot(),before);
  f.p.read<any>('artifactOffers').metadata={keep:[1,2]};f.p.read<any>('artifactOffers').terms[term.id].metadata={keep:7};assert.equal(f.buy().res,1);const cold=f.cold().read<any>('artifactOffers');assert.equal(cold.terms[term.id].bought[1501],3);assert.deepEqual(cold.metadata,{keep:[1,2]});assert.deepEqual(cold.terms[term.id].metadata,{keep:7});
});
for(const kind of ['reward','zeroPrice','priceOverflow','wrongSku','limit','condition','metadata','duplicateId','overlapSku','product'])test('invalid artifact '+kind+' config rejects queries and transaction',t=>{
  const term=terms[0],f=fixture(t),adapter=Object.create(data),o=offer(term);adapter.records=(table:string,sheet:string)=>{const rows=data.records<any>(table,sheet);if(table!=='activity_data'||sheet!=='2')return rows;const row={...term};
    if(kind==='zeroPrice')row.rules='[{1501,3688,0,1,260101}]';if(kind==='priceOverflow')row.rules='[{1501,3688,32768,1,260101}]';if(kind==='wrongSku')row.rules='[{1401,3688,328,1,260101}]';if(kind==='limit')row.rules='[{1501,3688,328,0,260101}]';if(kind==='condition')row.condition={lev:'bad'};if(kind==='metadata')row.rules2='{1,2,3}';
    if(kind==='duplicateId')return[...rows,row];if(kind==='overlapSku')return[...rows,{...row,id:9999001,activity_id:2604}];return rows.map(r=>r.id===term.id?row:r);};
  adapter.record=(table:string,sheet:string,id:number)=>kind==='reward'&&table==='activity_data'&&sheet==='3'&&id===o.awardId?{id,award:{0:{type:'gain',label:'item',base_id:99999999,num:1}}}:kind==='product'&&table==='charge_data'&&sheet==='product'&&id===1501?{...data.record<any>(table,sheet,id),type:14}:data.record(table,sheet,id);
  f.world.deps.data=adapter;const before=f.snapshot();assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.call(19076,{activity_id:term.activity_id}).status,0);assert.deepEqual(f.snapshot(),before);
});
for(const kind of ['resource','item'])test('artifact '+kind+' award overflow rolls back all',t=>{
  const match=(d:any)=>kind==='resource'?!!resourceLabelOfItem(d.base_id)&&d.base_id!==2:!resourceLabelOfItem(d.base_id),term=terms.find(t=>Object.values<any>(data.record<any>('activity_data','3',offer(t).awardId)!.award).some(match))!,f=fixture(t,term),d=Object.values<any>(data.record<any>('activity_data','3',offer(term).awardId)!.award).find(match);
  if(kind==='resource'){f.p.read<any>('wallet').res[labelToAttr(resourceLabelOfItem(d.base_id)!)!]=0xffffffff;f.p.markDirty('wallet');}else{f.p.read<any>('bag').items=[{id:999,base_id:d.base_id,num:0xffffffff,bind:1}];f.p.markDirty('bag');}f.p.flush(true);const before=f.snapshot();assert.equal(f.buy().res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
