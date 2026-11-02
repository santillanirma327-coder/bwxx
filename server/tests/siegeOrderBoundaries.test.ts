import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {SiegeModule,getSiegeSave} from '../src/game/modules/siege.ts';
import {encodeFrame} from '../src/net/codec.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config'),schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8'));
const queries=[31881,31882],writes=[31886,31887,31888,31889,31890,31891,31892];
const argumentsFor=(cmd:number)=>cmd===31886?{num:1}:cmd===31889?{lev:1}:cmd>=31890?{id:1}:{};
function fixture(t:TestContext,lev=80,initialize=true){
  const db=new Db(':memory:');t.after(()=>db.close());const repo=new Repo(db);
  const a=repo.findOrCreateAccount({account:'siege-order-boundary',zoneId:1});let now=Date.parse('2026-11-02T12:00:00+08:00')/1000;
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'霸业边界',lev,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('wallet',{res:{'-3':6000},metadata:{keep:'wallet'}});p.set('bag',{items:[],next_id:1});p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});
  if(initialize)getSiegeSave(p,now);p.flush(true);
  const packets:any[]=[],handlers=new Map<number,Function>();
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){}};
  const session:any={player:p,world,send(cmd:number,value:any){encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({cmd,value:structuredClone(value)});}};
  const module=new SiegeModule();module.register({on:(cmd,fn)=>handlers.set(cmd,fn)});
  const call=(cmd:number,args:any=argumentsFor(cmd))=>{packets.length=0;handlers.get(cmd)!({world,session,cmd,data:args});return packets.find(x=>x.cmd===cmd)?.value;};
  const snap=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),global:repo.getGlobal('siege'),row:structuredClone(p.row),dirty:p.dirtyCount,
    cache:structuredClone(['siege','wallet','bag','unrelated'].map(key=>[key,p.peek(key)]))});
  return{db,repo,p,world,session,module,call,snap,packets,setNow:(value:number)=>now=value};
}

for(const cmd of queries)test(`siege order query${cmd} is detached and creates no SQL, defaults or dirty state`,t=>{
  const f=fixture(t,80,false);f.p.set('unrelated',{keep:'pending'});const before=f.snap();assert.equal(f.call(cmd).status,1);assert.deepEqual(f.snap(),before);
});
for(const cmd of queries)test(`siege order query${cmd} projects daily/month rollover without touching actual rights or pending data`,t=>{
  const f=fixture(t),o=f.p.read<any>('siege').order;Object.assign(o,{lev:12,is_adv:1,claimed_lev:[1],claimed_adv:[1],daily:{login:1}});f.p.markDirty('siege');f.p.flush(true);
  f.setNow(Date.parse('2026-12-01T00:00:00+08:00')/1000);f.p.set('unrelated',{keep:'pending'});const before=f.snap(),reply=f.call(cmd);
  assert.equal(reply.lev,1);assert.equal(reply.is_adv,0);assert.deepEqual(f.snap(),before);
});
for(const cmd of writes)test(`siege order rejection${cmd} rolls back defaults and retains unrelated pending`,t=>{
  const f=fixture(t,80,false);f.p.set('unrelated',{keep:'pending'});
  const args=cmd===31886?{num:0}:cmd===31889?{lev:51}:cmd>=31890?{id:999999}:{};
  if(cmd===31887){getSiegeSave(f.p,f.world.now()).order.reward_week=1;f.p.flush(true);f.p.set('unrelated',{keep:'pending'});}
  const before=f.snap();assert.equal(f.call(cmd,args).res,0);assert.deepEqual(f.snap(),before);assert.deepEqual(f.packets.map(x=>x.cmd),[cmd]);
});
for(const cmd of [...queries,...writes])for(const raw of ['{broken','null','[]','{"order":{"lev":-1}}'])test(`siege order${cmd} protects durable${raw} independently of warm cache`,t=>{
  const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,'siege');f.p.set('unrelated',{keep:'pending'});
  const before=f.snap(),reply=f.call(cmd);assert.equal(queries.includes(cmd)?reply.status:reply.res,0);assert.deepEqual(f.snap(),before);assert.deepEqual(f.packets.map(x=>x.cmd),[cmd]);
});
for(const bad of [null,[],{order:null},{order:{lev:51}},{order:{exp:-1}},{order:{is_adv:2}},{order:{claimed_lev:[1,1]}},{order:{claimed_adv:[-1]}},{order:{daily:{login:-1}}}])test(`malformed pending siege${JSON.stringify(bad)} never gets repaired into a purchase`,t=>{
  const f=fixture(t);f.p.set('siege',bad);const before=f.snap();assert.equal(f.call(31886).res,0);assert.deepEqual(f.snap(),before);
});
for(const cmd of writes)for(const closed of ['level','season'])test(`siege order${cmd} rejects ${closed} closure without mutation`,t=>{
  const f=fixture(t,closed==='level'?79:80);if(closed==='season')f.setNow(Date.parse('2026-11-26T00:00:00+08:00')/1000);
  f.p.set('unrelated',{keep:'pending'});const before=f.snap();assert.equal(f.call(cmd).res,0);assert.deepEqual(f.snap(),before);
});
for(const key of ['wallet','bag'])for(const raw of ['{broken','null','[]'])test(`order economic write cannot hide bad${key} SQL behind warm cache`,t=>{
  const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,key);const before=f.snap();
  assert.equal(f.call(key==='wallet'?31886:31889).res,0);assert.deepEqual(f.snap(),before);
});
test('cross-day partial save failure restores complete pending state and defers all notifications until successful retry',t=>{
  const f=fixture(t),o=f.p.read<any>('siege').order;Object.assign(o,{daily:{combat:3},claimed_daily:[1]});f.p.markDirty('siege');f.p.flush(true);
  f.setNow(f.world.now()+86400);f.p.set('unrelated',{keep:'pending'});const before=f.snap(),save=f.repo.saveModule.bind(f.repo);let count=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++count===2)throw Error('partial order failure');};
  assert.equal(f.call(31886).res,0);assert.equal(count,2);assert.deepEqual(f.snap(),before);assert.deepEqual(f.packets.map(x=>x.cmd),[31886]);
  f.repo.saveModule=save;assert.equal(f.call(31886).res,1);const cold=new Player(f.repo,f.repo.getRole(f.p.rid)!);
  assert.equal(cold.read<any>('wallet').res['-3'],5400);assert.equal(cold.read<any>('siege').order.lev,2);assert.deepEqual(cold.read<any>('siege').order.daily,{});
  assert.deepEqual(cold.read('unrelated'),{keep:'pending'});assert.deepEqual(cold.read<any>('wallet').metadata,{keep:'wallet'});
});
test('schema guard prevents later saveAll replacing bad siege SQL after a protected request',t=>{
  const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,'siege');const sql=f.db.all('SELECT * FROM role_module ORDER BY module');
  f.call(31881);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),sql);
});
test('login installs the durable guard before the native31901 entry can overwrite unreadable paid rights',t=>{
  const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,'siege');
  f.session.player=new Player(f.repo,f.repo.getRole(f.p.rid)!,f.world.now);
  f.module.onEnter({world:f.world,session:f.session,cmd:0,data:{},reply:f.session.send});
  assert.throws(()=>f.call(31901),/持久存档无法读取/);
  assert.equal(f.db.get<any>('SELECT data FROM role_module WHERE rid=? AND module=?',f.p.rid,'siege')!.data,'{broken');
  assert.equal(f.call(31881).status,0);assert.equal(f.call(31886).res,0);
});
test('siege pass uses Shanghai boundaries independently of server timezone',t=>{
  const original=process.env.TZ;t.after(()=>{if(original===undefined)delete process.env.TZ;else process.env.TZ=original;});
  for(const timezone of ['UTC','America/Los_Angeles']){
    process.env.TZ=timezone;const f=fixture(t);f.setNow(Date.parse('2026-11-25T23:59:59+08:00')/1000);let info=f.call(31881);
    assert.equal(info.status,1);assert.equal(info.end_time,Date.parse('2026-11-26T00:00:00+08:00')/1000);
    f.setNow(info.end_time);info=f.call(31881);assert.equal(info.status,0);assert.equal(f.call(31882).status,0);
    const before=f.snap();assert.equal(f.call(31886).res,0);assert.deepEqual(f.snap(),before);
  }
});
test('existing earned free and advanced rewards preserve independent claim lists and cold durability',t=>{
  const f=fixture(t),o=f.p.read<any>('siege').order;Object.assign(o,{lev:2,is_adv:1,claimed_lev:[1]});f.p.markDirty('siege');f.p.flush(true);
  assert.equal(f.call(31889,{lev:1}).res,1);assert.equal(f.p.read<any>('wallet').res['-3'],6020);assert.equal(f.call(31889,{lev:1}).res,0);
  assert.equal(f.call(31889,{lev:2}).res,1);const cold=new Player(f.repo,f.repo.getRole(f.p.rid)!);
  assert.deepEqual(cold.read<any>('siege').order.claimed_lev,[1,2]);assert.deepEqual(cold.read<any>('siege').order.claimed_adv,[1,2]);assert.equal(cold.read<any>('wallet').res['-3'],6060);
});

test('successful level purchase publishes refreshed claims then level only after durable commit',t=>{
  const f=fixture(t),observed:any[]=[];const send=f.session.send;
  f.session.send=(cmd:number,value:any)=>{observed.push({cmd,gold:f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-3'],lev:f.repo.loadModule<any>(f.p.rid,'siege',null).order.lev});send(cmd,value);};
  assert.equal(f.call(31886).res,1);
  assert.deepEqual(f.packets.filter(x=>[31882,31881].includes(x.cmd)).map(x=>[x.cmd,x.value.lev]),[[31882,2],[31881,2]]);
  assert.ok(observed.every(x=>x.gold===5400&&x.lev===2));
});
