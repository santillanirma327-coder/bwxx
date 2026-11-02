import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createModules} from '../src/game/modules/index.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {encodeFrame} from '../src/net/codec.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config'), schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
const terms = data.records<any>('activity_data', '2').filter(r => r.activity_id === 2701).sort((a,b) => a.start_time-b.start_time);
const offers = (term: any) => [...term.rules.matchAll(/\{([\d,]+)\}/g)].map(m => m[1].split(',').map(Number));
function fixture(t: TestContext, term = terms[0]) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close()); let now = term.start_time;
  const a = repo.findOrCreateAccount({account: 'jingzhou-chamber', zoneId: 1});
  const p = new Player(repo, repo.createRole({accountId:a.id, zoneId:1, name:'荆州商会', lev:80, career:0, sex:1, realm:1, gold:0}), () => now);
  p.set('wallet', {res:{[RES_ATTR.gold]:100000}, metadata:{keep:'wallet'}}); p.set('bag', {items:[], next_id:1000, metadata:{keep:'bag'}});
  p.set('hero', {heroes:[], next_id:1, max_num:100, buy_count:0});
  const packets: any[] = [], handlers = new Map<number, Function>();
  const world: any = {deps:{...WORLD_DEPS(data), repo}, now:() => now, log:{info(){},warn(){},error(){}}, getOnline(){}, broadcast(){}, invalidateRank(){}, modules:[]};
  const session: any = {player:p, world, send(cmd:number,value:any) {encodeFrame(cmd, schemas[cmd], value, {fillDefaults:false});packets.push({cmd,value:structuredClone(value)});}};
  const ctx = (cmd=0,args={}) => ({world, session, cmd, data:args, reply:session.send});
  const modules = createModules();
  for (const m of modules) m.register({on:(cmd,fn) => handlers.set(cmd,fn)});
  const recharge: any = modules.find(m => m.name === 'recharge');
  for (const name of ['welfare','recharge','jingzhouChamber']) modules.find(m => m.name === name)?.onEnter?.(ctx());
  p.flush(true); packets.length=0;
  const call = (cmd:number,args={}) => {packets.length=0;assert.ok(handlers.has(cmd), 'real handler '+cmd+' must be registered');handlers.get(cmd)!(ctx(cmd,args));return packets.find(p => p.cmd===cmd)?.value;};
  const snapshot = () => ({sql:db.all('SELECT * FROM role_module ORDER BY module'), role:repo.getRole(p.rid), row:structuredClone(p.row), dirty:p.dirtyCount,
    cache:structuredClone(['wallet','bag','welfare','recharge','jingzhouChamber','unrelated'].map(k => [k,p.peek(k)]))});
  return {db,repo,p,world,packets,ctx,call,recharge,snapshot,now:(v:number) => {now=v;}, buy:(id:number) => call(12302,{type:0,reward_id:id}), cold:() => new Player(repo,repo.getRole(p.rid)!,() => now)};
}
for (const term of [terms[0],terms[199],terms.at(-1)]) for (const [sku,,price,limit,awardId] of offers(term))
test(`chamber original term${term.id} SKU${sku} pays exact gold and delivers the complete original award once`,t => {
  const f=fixture(t,term), initial=f.snapshot(), gold=getRes(f.p,RES_ATTR.gold);
  const info=f.call(19074); assert.equal(info.status,1); assert.equal(info.start_time,term.start_time); assert.equal(info.end_time,term.end_time);
  const row=info.list.find((r:any) => r.charge_id===sku);assert.equal(row.price,price);assert.equal(row.limit,limit);
  assert.equal(f.call(19002).activity_list.find((r:any) => r.activity_id===2701)?.status,1);
  assert.equal(f.buy(sku).res,1);
  const expected=Object.values<any>(data.record<any>('activity_data','3',awardId)!.award).map(d => ({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);
  assert.deepEqual([...f.packets.find(p=>p.cmd===17021).value.list].sort((a,b)=>a.base_id-b.base_id),expected);
  assert.equal(getRes(f.p,RES_ATTR.gold)-gold,-price*10+expected.filter(r=>r.base_id===2).reduce((n,r)=>n+r.num,0));
  assert.deepEqual(f.p.read('recharge'), initial.cache.find(([k])=>k==='recharge')![1]);
  assert.equal(getRes(f.p,RES_ATTR.money),0);assert.equal(getRes(f.p,RES_ATTR.every_day_charge),0);
  assert.equal(f.p.read<any>('jingzhouChamber').terms[term.id].bought[sku],1);
  const update=f.packets.find(p=>p.cmd===19075)?.value;assert.deepEqual(update,{res:1,msg:'',charge_id:sku,buy_times:1});
  for (const key of ['wallet','bag','recharge','welfare','jingzhouChamber'])assert.deepEqual(f.cold().read(key),f.p.read(key));
  const done=f.snapshot(); assert.equal(f.buy(sku).res,0); assert.deepEqual(f.snapshot(),done);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
test('query and closed dates do not create defaults or commit unrelated pending',t => {
  const f=fixture(t);f.p.set('unrelated',{keep:1});const before=f.snapshot();
  assert.equal(f.call(19074).status,1);assert.deepEqual(f.snapshot(),before);
  for(const time of [terms[0].start_time-1,terms.at(-1).end_time+1,1793592000]) {
    f.now(time);assert.equal(f.call(19074).status,0);assert.equal(f.buy(1601).res,0);assert.deepEqual(f.snapshot(),before);
  }
});
test('end timestamp is inclusive and the next exact term has its own quota and rewards',t => {
  const f=fixture(t);f.now(terms[0].end_time);assert.equal(f.buy(1601).res,1);
  f.now(terms[1].start_time);assert.equal(f.call(19074).list[0].buy_times,0);assert.equal(f.buy(1601).res,1);
  const s=f.p.read<any>('jingzhouChamber');assert.equal(s.terms[terms[0].id].bought[1601],1);assert.equal(s.terms[terms[1].id].bought[1601],1);
  f.now(terms[0].start_time);const before=f.snapshot();assert.equal(f.buy(1601).res,0);assert.deepEqual(f.snapshot(),before);
});
test('a return of gold cannot finance the upfront payment',t => {
  const f=fixture(t);f.p.read<any>('wallet').res[RES_ATTR.gold]=9;f.p.markDirty('wallet');f.p.flush(true);const before=f.snapshot();
  assert.equal(f.buy(1601).res,0);assert.deepEqual(f.snapshot(),before);
});
test('bulk fulfillment rejects before a partial debit, reward or counter',t => {
  const f=fixture(t),before=f.snapshot();assert.throws(()=>f.p.commitMutation(()=>f.recharge.deliverProduct(f.ctx(),1601,2)),/商会.*上限/);assert.deepEqual(f.snapshot(),before);
});
test('partial SQL failure rolls back payment, reward, claim and notifications and can retry once',t => {
  const f=fixture(t);f.p.set('unrelated',{keep:2});const before=f.snapshot(),save=f.repo.saveModule.bind(f.repo);let n=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++n===2)throw Error('partial chamber SQL');};
  assert.equal(f.buy(1602).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
  f.repo.saveModule=save;assert.equal(f.buy(1602).res,1);assert.equal(f.buy(1602).res,0);
});
for(const source of ['sql','pending'])for(const bad of [[],{version:1,terms:[]},{version:1,terms:{bad:{}}}])
test(`bad chamber ${source} ${JSON.stringify(bad)} is retained despite a clean other layer`,t=>{
  const f=fixture(t);assert.equal(f.buy(1601).res,1);
  if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'jingzhouChamber');else f.p.set('jingzhouChamber',bad);
  f.p.markDirty('jingzhouChamber');const before=f.snapshot();assert.equal(f.call(19074).status,0);assert.equal(f.buy(1602).res,0);assert.deepEqual(f.snapshot(),before);
  assert.throws(()=>f.p.commitMutation(()=>f.p.set('unrelated',{overwrite:true})));assert.deepEqual(f.snapshot(),before);
});
test('malformed durable JSON cannot become a new counter',t=>{
  const f=fixture(t);assert.equal(f.buy(1601).res,1);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{',f.p.rid,'jingzhouChamber');
  const before=f.snapshot();assert.equal(f.buy(1602).res,0);assert.deepEqual(f.snapshot(),before);
});
for(const key of ['wallet','bag','recharge'])for(const source of ['sql','pending'])test(`chamber purchase retains bad ${key} ${source}`,t=>{
  const f=fixture(t);if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','[]',f.p.rid,key);else f.p.set(key,[]);
  const before=f.snapshot();assert.equal(f.buy(1601).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
test('unmatched SKU, wrong price, overlapping terms and invalid award fail without effects',t=>{
  for(const variant of ['sku','price','overlap','award']){
    const f=fixture(t),adapter=Object.create(data);adapter.records=(table:string,sheet:string)=>{
      const rows=data.records<any>(table,sheet);if(table!=='activity_data'||sheet!=='2')return rows;
      const row={...terms[0]};if(variant==='sku')row.rules=row.rules.replace('1601','990001');if(variant==='price')row.rules=row.rules.replace('1601,30,1,1','1601,30,2,1');
      return variant==='overlap'?[...rows,{...row,id:9999999}]:rows.map(r=>r.id===row.id?row:r);
    };
    adapter.record=(table:string,sheet:string,id:number)=>variant==='award'&&table==='activity_data'&&sheet==='3'&&id===270101?{id,award:{0:{type:'gain',label:'item',base_id:99999999,num:1}}}:data.record(table,sheet,id);
    f.world.deps.data=adapter;const before=f.snapshot();assert.equal(f.call(19074).status,0);assert.equal(f.buy(1601).res,0);assert.deepEqual(f.snapshot(),before);
  }
});
test('metadata and historical purchases survive the next term and cold load',t=>{
  const f=fixture(t);assert.equal(f.buy(1601).res,1);const s=f.p.read<any>('jingzhouChamber');s.metadata={keep:[1,2]};f.p.markDirty('jingzhouChamber');f.p.flush(true);
  f.now(terms[1].start_time);assert.equal(f.buy(1602).res,1);assert.deepEqual(f.cold().read<any>('jingzhouChamber').metadata,{keep:[1,2]});
});
test('durable purchased markers cannot be hidden by a legitimate but older pending view',t=>{
  const f=fixture(t);assert.equal(f.buy(1601).res,1);
  const s=structuredClone(f.p.read<any>('jingzhouChamber'));s.terms[terms[0].id].bought[1602]=1;f.repo.saveModule(f.p.rid,'jingzhouChamber',s);
  const before=f.snapshot();assert.equal(f.call(19074).list.find((r:any)=>r.charge_id===1602).buy_times,1);assert.equal(f.buy(1602).res,0);assert.deepEqual(f.snapshot(),before);
});
for(const kind of ['resource','item'])test(`overflowing ${kind} reward rolls back all purchase effects`,t=>{
  const f=fixture(t);
  if(kind==='resource'){f.p.read<any>('wallet').res[RES_ATTR.gold]=0xffffffff;f.p.markDirty('wallet');}
  else {f.p.read<any>('bag').items=[{id:999,base_id:2000082,num:0xffffffff,bind:1}];f.p.markDirty('bag');}
  f.p.flush(true);const before=f.snapshot();assert.equal(f.buy(1601).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
