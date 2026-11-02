import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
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

const data = new GameData('data/config'), schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
const terms = data.records<any>('activity_data', '2').filter(r => [8,39].includes(r.type)).sort((a,b) => a.start_time-b.start_time);
const offers = (term: any) => [...term.rules.matchAll(/\{([\d,]+)\}/g)].map(m => m[1].split(',').map(Number));
function fixture(t: TestContext, term = terms[0]) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close()); let now = term.start_time;
  const a = repo.findOrCreateAccount({account: 'limited-markets', zoneId: 1});
  const p = new Player(repo, repo.createRole({accountId:a.id, zoneId:1, name:'限时商市', lev:140, career:0, sex:1, realm:1, gold:0}), () => now);
  p.set('wallet', {res:{[RES_ATTR.gold]:100000}, metadata:{keep:'wallet'}}); p.set('bag', {items:[], next_id:1000, metadata:{keep:'bag'}});
  p.set('hero', {heroes:[], next_id:1, max_num:100, buy_count:0});
  const packets: any[] = [], handlers = new Map<number, Function>();
  const world: any = {deps:{...WORLD_DEPS(data), repo}, now:() => now, log:{info(){},warn(){},error(){}}, getOnline(){}, broadcast(){}, invalidateRank(){}, modules:[]};
  const session: any = {player:p, world, send(cmd:number,value:any) {encodeFrame(cmd, schemas[cmd], value, {fillDefaults:false});packets.push({cmd,value:structuredClone(value)});}};
  const ctx = (cmd=0,args={}) => ({world, session, cmd, data:args, reply:session.send});
  const modules = createModules();
  for (const m of modules) m.register({on:(cmd,fn) => handlers.set(cmd,fn)});
  const recharge: any = modules.find(m => m.name === 'recharge');
  for (const name of ['welfare','recharge','limitedMarkets']) modules.find(m => m.name === name)?.onEnter?.(ctx());
  p.flush(true); packets.length=0;
  const call = (cmd:number,args={}) => {packets.length=0;assert.ok(handlers.has(cmd), 'real handler '+cmd+' must be registered');handlers.get(cmd)!(ctx(cmd,args));return packets.find(p => p.cmd===cmd)?.value;};
  const snapshot = () => ({sql:db.all('SELECT * FROM role_module ORDER BY module'), role:repo.getRole(p.rid), row:structuredClone(p.row), dirty:p.dirtyCount,
    cache:structuredClone(['wallet','bag','welfare','recharge','limitedMarkets','unrelated'].map(k => [k,p.peek(k)]))});
  return {db,repo,p,world,packets,ctx,call,recharge,snapshot,now:(v:number) => {now=v;}, buy:(id:number) => call(12302,{type:0,reward_id:id}), cold:() => new Player(repo,repo.getRole(p.rid)!,() => now)};
}
const parse=(term:any)=>offers(term).map(a=>({sku:a[0],limit:a[1],level:a.length===4?a[2]:1,award:a.at(-1)}));
const query=(term:any)=>term.type===8?19031:19301;
const products=data.records<any>('charge_data','product').filter(p=>[12,21].includes(p.type));
for(const product of products)test(`market SKU${product.id} exact original rewards and full upfront gold; no cash credit`,t=>{
  const term=terms.find(t=>parse(t).some(o=>o.sku===product.id&&o.level>1))??terms.find(t=>parse(t).some(o=>o.sku===product.id));
  const offer=parse(term).find(o=>o.sku===product.id)!,f=fixture(t,term),before=f.snapshot(),gold=getRes(f.p,RES_ATTR.gold);
  const info=f.call(query(term),{activity_id:term.activity_id});assert.equal(info.status,1);assert.equal(info.unique_id,term.id);
  const entry=info.good_list.find((r:any)=>r.charge_id===product.id);assert.equal(entry.buy_times,offer.limit);assert.equal(entry.left_times,offer.limit);
  assert.ok(f.call(19002).activity_list.some((r:any)=>r.activity_id===term.activity_id));
  assert.equal(f.buy(product.id).res,1);
  const expected=Object.values<any>(data.record<any>('activity_data','3',offer.award)!.award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);
  assert.deepEqual([...f.packets.find(p=>p.cmd===17021).value.list].sort((a,b)=>a.base_id-b.base_id),expected);
  assert.equal(getRes(f.p,RES_ATTR.gold)-gold,-product.price*10+expected.filter(d=>d.base_id===2).reduce((n,d)=>n+d.num,0));
  assert.deepEqual(f.p.read('recharge'),before.cache.find(([k])=>k==='recharge')![1]);
  assert.equal(getRes(f.p,RES_ATTR.money),0);assert.equal(getRes(f.p,RES_ATTR.every_day_charge),0);
  assert.deepEqual(f.packets.find(p=>p.cmd===query(term)+1)?.value,{charge_id:product.id,left_times:offer.limit-1});
  assert.equal(f.p.read<any>('limitedMarkets').terms[term.id].bought[product.id],1);
  for(const key of ['wallet','bag','recharge','welfare','limitedMarkets'])assert.deepEqual(f.cold().read(key),f.p.read(key));
});
test('queries are pure, exact activity IDs and closed real dates reject without creating a save',t=>{
  const f=fixture(t);f.p.set('unrelated',{keep:1});const before=f.snapshot();
  assert.equal(f.call(19031,{activity_id:terms[0].activity_id}).status,1);assert.deepEqual(f.snapshot(),before);
  assert.equal(f.call(19031,{activity_id:3901}).status,0);assert.equal(f.call(19301,{activity_id:801}).status,0);assert.deepEqual(f.snapshot(),before);
  f.now(1793592000);for(const cmd of [19031,19301])assert.equal(f.call(cmd,{activity_id:cmd===19031?801:3901}).status,0);
  for(const p of products)assert.equal(f.buy(p.id).res,0);assert.deepEqual(f.snapshot(),before);
});
for(const level of [125,140])test(`product minimum level ${level} is independent of event gate`,t=>{
  const term=terms.find(t=>parse(t).some(o=>o.level===level)&&Number(t.condition?.lev??1)<level)!,offer=parse(term).find(o=>o.level===level)!,f=fixture(t,term);
  f.p.row.lev=level-1;const before=f.snapshot();assert.equal(f.call(query(term),{activity_id:term.activity_id}).good_list.some((r:any)=>r.charge_id===offer.sku),false);assert.equal(f.buy(offer.sku).res,0);assert.deepEqual(f.snapshot(),before);
  f.p.row.lev=level;assert.equal(f.buy(offer.sku).res,1);
});
test('whole event minimum level blocks both directory and purchase',t=>{
  const term=terms.find(t=>Number(t.condition?.lev)===125)!,f=fixture(t,term),sku=parse(term)[0].sku;f.p.row.lev=124;const before=f.snapshot();
  assert.equal(f.call(query(term),{activity_id:term.activity_id}).status,0);assert.equal(f.call(19002).activity_list.some((r:any)=>r.activity_id===term.activity_id),false);
  assert.equal(f.buy(sku).res,0);assert.deepEqual(f.snapshot(),before);f.p.row.lev=125;assert.equal(f.buy(sku).res,1);
});
test('same-period quota does not reset at midnight; inclusive end and next period are exact',t=>{
  const term=terms[0],next=terms.find(t=>t.type===term.type&&t.start_time>term.end_time)!,f=fixture(t,term),o=parse(term)[1];
  assert.equal(f.buy(o.sku).res,1);f.now(term.start_time+86400);assert.equal(f.call(query(term),{activity_id:term.activity_id}).good_list.find((r:any)=>r.charge_id===o.sku).left_times,o.limit-1);
  f.now(term.end_time);for(let i=1;i<o.limit;i++)assert.equal(f.buy(o.sku).res,1);const before=f.snapshot();assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),before);
  f.now(term.end_time+1);assert.notEqual(f.call(query(term),{activity_id:term.activity_id}).unique_id,term.id);f.now(next.start_time);assert.equal(f.buy(o.sku).res,1);
  f.now(term.start_time);const done=f.snapshot();assert.equal(f.buy(parse(term)[0].sku).res,0);assert.deepEqual(f.snapshot(),done);
});
test('simultaneous families and historical type21 in activity8 preserve exact ownership',t=>{
  const term=terms.find(t=>t.type===8&&parse(t).some(o=>data.record<any>('charge_data','product',o.sku)?.type===21))!,f=fixture(t,term);
  const o=parse(term).find(o=>data.record<any>('charge_data','product',o.sku)?.type===21)!;assert.equal(f.buy(o.sku).res,1);assert.equal(f.packets.find(p=>p.cmd===19032)?.value.charge_id,o.sku);assert.equal(f.packets.some(p=>p.cmd===19302),false);
  const latest=terms.at(-1)!;f.now(latest.start_time);const active=terms.filter(t=>t.start_time<=latest.start_time&&t.end_time>=latest.start_time);assert.equal(active.length,2);
  for(const term of active){assert.equal(f.call(query(term),{activity_id:term.activity_id}).status,1);assert.equal(f.buy(parse(term)[0].sku).res,1);}
});
test('upfront affordability, bulk quota, partial SQL rollback and retry',t=>{
  const f=fixture(t),o=parse(terms[0])[0],price=data.record<any>('charge_data','product',o.sku)!.price;
  f.p.read<any>('wallet').res[RES_ATTR.gold]=price*10-1;f.p.markDirty('wallet');f.p.flush(true);let before=f.snapshot();assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),before);
  f.p.read<any>('wallet').res[RES_ATTR.gold]=100000;f.p.markDirty('wallet');f.p.flush(true);before=f.snapshot();assert.throws(()=>f.p.commitMutation(()=>f.recharge.deliverProduct(f.ctx(),o.sku,o.limit+1)));assert.deepEqual(f.snapshot(),before);
  f.p.set('unrelated',{keep:2});before=f.snapshot();const save=f.repo.saveModule.bind(f.repo);let n=0;f.repo.saveModule=(...args)=>{save(...args);if(++n===2)throw Error('partial market SQL');};
  assert.equal(f.buy(o.sku).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);f.repo.saveModule=save;assert.equal(f.buy(o.sku).res,1);
});
for(const source of ['sql','pending'])for(const bad of [null,[],{version:1,terms:[]},{version:1,terms:{bad:{}}}])test(`bad market ${source} ${JSON.stringify(bad)} preserved`,t=>{
  const f=fixture(t);assert.equal(f.buy(1201).res,1);if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'limitedMarkets');else f.p.set('limitedMarkets',bad);
  f.p.markDirty('limitedMarkets');const before=f.snapshot();assert.equal(f.call(19031,{activity_id:801}).status,0);assert.equal(f.call(19002).activity_list.some((r:any)=>r.activity_id===801),false);assert.equal(f.buy(1202).res,0);assert.deepEqual(f.snapshot(),before);
  assert.throws(()=>f.p.commitMutation(()=>f.p.set('unrelated',{overwrite:true})));assert.deepEqual(f.snapshot(),before);
});
for(const key of ['wallet','bag','recharge'])for(const source of ['sql','pending'])test(`market bad ${key} ${source} retains all state`,t=>{
  const f=fixture(t);if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','[]',f.p.rid,key);else f.p.set(key,[]);const before=f.snapshot();assert.equal(f.buy(1201).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
test('SQL counts dominate stale pending; metadata survives cold load',t=>{
  const f=fixture(t);assert.equal(f.buy(1201).res,1);const durable=structuredClone(f.p.read<any>('limitedMarkets'));durable.terms[terms[0].id].bought[1202]=parse(terms[0]).find(o=>o.sku===1202)!.limit;f.repo.saveModule(f.p.rid,'limitedMarkets',durable);
  let before=f.snapshot();assert.equal(f.buy(1202).res,0);assert.deepEqual(f.snapshot(),before);
  f.p.read<any>('limitedMarkets').metadata={keep:[1,2]};f.p.markDirty('limitedMarkets');assert.equal(f.buy(1203).res,1);assert.deepEqual(f.cold().read<any>('limitedMarkets').metadata,{keep:[1,2]});assert.equal(f.cold().read<any>('limitedMarkets').terms[terms[0].id].bought[1202],6);
});
test('malformed durable JSON is retained',t=>{
  const f=fixture(t);assert.equal(f.buy(1201).res,1);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{',f.p.rid,'limitedMarkets');const before=f.snapshot();assert.equal(f.buy(1202).res,0);assert.deepEqual(f.snapshot(),before);
});
test('background and unrelated saves cannot erase durable counts hidden by an older valid pending view',t=>{
  const f=fixture(t);assert.equal(f.buy(1201).res,1);const s=structuredClone(f.p.read<any>('limitedMarkets'));s.terms[terms[0].id].bought[1202]=6;f.repo.saveModule(f.p.rid,'limitedMarkets',s);
  f.p.markDirty('limitedMarkets');const before=f.snapshot();assert.throws(()=>f.p.commitMutation(()=>f.p.set('unrelated',{overwrite:true})));assert.deepEqual(f.snapshot(),before);
  assert.equal(f.p.flush(true),false);assert.deepEqual(f.snapshot(),before);assert.equal(f.buy(1203).res,1);assert.equal(f.cold().read<any>('limitedMarkets').terms[terms[0].id].bought[1202],6);
});
for(const field of ['start','end','sku','count','negative','fraction'])test(`invalid market ${field} counter is rejected independently`,t=>{
  const f=fixture(t);assert.equal(f.buy(1201).res,1);const s=structuredClone(f.p.read<any>('limitedMarkets')),v=s.terms[terms[0].id];
  if(field==='start')v.start++;if(field==='end')v.end--;if(field==='sku')v.bought[1301]=1;if(field==='count')v.bought[1201]=2;if(field==='negative')v.bought[1202]=-1;if(field==='fraction')v.bought[1202]=0.5;
  f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(s),f.p.rid,'limitedMarkets');const before=f.snapshot();assert.equal(f.buy(1202).res,0);assert.deepEqual(f.snapshot(),before);
});
test('overlapping families with one SKU are ambiguous even when a level gate filters one out',t=>{
  const f=fixture(t),adapter=Object.create(data),other=terms.find(t=>t.type===39)!;
  adapter.records=(table:string,sheet:string)=>{const rows=data.records<any>(table,sheet);return table==='activity_data'&&sheet==='2'?rows.map(r=>r.id===other.id?{...r,start_time:terms[0].start_time,end_time:terms[0].end_time,condition:{lev:'125'},rules:'[{1201,1,140,1}]'}:r):rows;};
  f.world.deps.data=adapter;f.p.row.lev=80;const before=f.snapshot();assert.equal(f.buy(1201).res,0);assert.deepEqual(f.snapshot(),before);
});
for(const variant of ['reward','limit','level','condition','overlap','price'])test(`invalid market ${variant} configuration fails without partial effects`,t=>{
  const f=fixture(t),adapter=Object.create(data),term=terms[0];
  adapter.records=(table:string,sheet:string)=>{const rows=data.records<any>(table,sheet);if(table!=='activity_data'||sheet!=='2')return rows;const row={...term};
    if(variant==='limit')row.rules='[{1201,0,1}]';if(variant==='level')row.rules='[{1201,1,999,1}]';if(variant==='condition')row.condition={lev:'bad'};
    return variant==='overlap'?[...rows,{...row,id:9999999}]:rows.map(r=>r.id===term.id?row:r);};
  adapter.record=(table:string,sheet:string,id:number)=>variant==='reward'&&table==='activity_data'&&sheet==='3'&&id===1?{id,award:{0:{type:'gain',label:'item',base_id:99999999,num:1}}}:variant==='price'&&table==='charge_data'&&sheet==='product'&&id===1201?{...data.record<any>(table,sheet,id),price:NaN}:data.record(table,sheet,id);
  f.world.deps.data=adapter;const before=f.snapshot();assert.equal(f.buy(1201).res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.call(19031,{activity_id:801}).status,0);
});
for(const kind of ['resource','item'])test(`market ${kind} reward overflow rolls back all effects`,t=>{
  const match=(d:any)=>kind==='resource'?d.base_id<1000&&d.base_id!==2:d.base_id>1000;
  const term=terms.find(t=>parse(t).some(o=>Object.values<any>(data.record<any>('activity_data','3',o.award)!.award).some(match)))!,f=fixture(t,term);
  const offer=parse(term).find(o=>Object.values<any>(data.record<any>('activity_data','3',o.award)!.award).some(match))!;
  if(kind==='resource'){const d=Object.values<any>(data.record<any>('activity_data','3',offer.award)!.award).find(match);f.p.read<any>('wallet').res[labelToAttr(resourceLabelOfItem(d.base_id)!)!]=0xffffffff;}
  else{const id=Object.values<any>(data.record<any>('activity_data','3',offer.award)!.award).find(d=>d.base_id>1000).base_id;f.p.read<any>('bag').items=[{id:999,base_id:id,num:0xffffffff,bind:1}];f.p.markDirty('bag');}
  f.p.markDirty('wallet');f.p.flush(true);const before=f.snapshot();assert.equal(f.buy(offer.sku).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
