import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ArtifactModule,getArtifactSave} from '../src/game/modules/artifact.ts';
import {getBag} from '../src/game/services/item.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {Session} from '../src/game/session.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {assertArtifactSearchSave,resetArtifactSearchQuota} from '../src/game/services/artifactSearchStateValidation.ts';

function fixture(t:TestContext){
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),world=new World({...WORLD_DEPS(data),repo});t.after(()=>{world.stop();db.close();});
  const a=repo.findOrCreateAccount({account:'artifact-search-authority',zoneId:1});let p=world.createPlayer(repo.createRole({accountId:a.id,zoneId:1,name:'神器次数来源',lev:160,career:0,sex:1,realm:0,gold:0}));
  p.set('wallet',{res:{'-3':10000}});getBag(p);getArtifactSave(p);assert.ok(p.flush(true));
  const initial=structuredClone(p.read<any>('artifact')),packets:any[]=[],handlers=new Map<number,any>();new ArtifactModule().register({on:(id,h)=>handlers.set(id,h)});
  const state=()=>structuredClone({rows:db.all('SELECT * FROM role_module ORDER BY module'),roles:db.all('SELECT * FROM role'),globals:db.all('SELECT * FROM global_kv ORDER BY k'),dirty:p.dirtyCount,artifact:p.peek('artifact'),bag:p.peek('bag'),wallet:p.peek('wallet'),proof:p.peek('proof')});
  const write=(value:unknown)=>db.run("UPDATE role_module SET data=? WHERE rid=? AND module='artifact'",typeof value==='string'?value:JSON.stringify(value),p.rid);
  const call=(cmd=31402,args:any={type:1,times:1})=>{packets.length=0;const session:any={player:p,world,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};try{handlers.get(cmd)({cmd,data:args,world,session,reply:session.send});}catch(error){if(cmd!==31401)throw error;}return packets.findLast(row=>row.cmd===cmd)?.data;};
  return{db,repo,data,world,get p(){return p;},initial,packets,state,write,call,reload(){p=world.createPlayer(repo.getRole(p.rid)!);},cold:()=>new Player(new Repo(db),repo.getRole(p.rid)!)};
}
for(const mode of ['spent','json','negative-free','string-draws'])test(`actual SQL ${mode} cannot hide behind warm artifact search state`,t=>{
  const f=fixture(t),bad=structuredClone(f.initial);if(mode==='spent'){bad.free_used=3;bad.buy_used=10;}if(mode==='negative-free')bad.free_used=-1;if(mode==='string-draws')bad.total_draws='bad';
  f.write(mode==='json'?'{broken':bad);f.p.set('proof',{keep:7});const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
for(const key of ['free_used','buy_used','total_draws','next_free_time','active','day'])for(const source of ['sql','pending'])test(`artifact search refuses malformed ${source}/${key} before payment or reward`,t=>{
  const f=fixture(t),bad=structuredClone(f.initial);bad[key]=key==='day'?'2026-02-30':key==='active'?2:'bad';if(source==='sql')f.write(bad);else f.p.set('artifact',bad);
  const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
test('31401 is detached and cannot initialize real artifact/bag saves or reset dirty daily evidence',t=>{
  const f=fixture(t);const cold=f.cold();f.db.run("DELETE FROM role_module WHERE rid=? AND module IN ('artifact','bag')",f.p.rid);f.reload();
  const before=f.state();assert.ok(f.call(31401));assert.deepEqual(f.state(),before);assert.equal(cold.rid,f.p.rid);
});
test('31401 refuses newer consumed SQL rather than projecting stale free allowance',t=>{
  const f=fixture(t);f.write({...f.initial,free_used:3,buy_used:10});const before=f.state();assert.equal(f.call(31401),undefined);assert.deepEqual(f.state(),before);
});
test('background flush with a fresh Repo cannot roll back consumed daily quota or lifetime cursor',t=>{
  const f=fixture(t);f.write({...f.initial,free_used:3,total_draws:30});const repo=new Repo(f.db),p=new Player(repo,repo.getRole(f.p.rid)!);p.set('artifact',f.initial);p.set('proof',{keep:9});
  const before=f.db.all('SELECT * FROM role_module ORDER BY module');assert.equal(p.saveAll(),false);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),before);assert.equal(p.dirtyCount,2);
});
test('dismantle validator registration must retain search-counter protection on later background saves',t=>{
  const f=fixture(t),before=f.state();assert.equal(f.call(31305,{list:[{id:13020010}]}).res,0);assert.deepEqual(f.state(),before);
  f.write({...f.initial,free_used:3,total_draws:10});f.p.set('proof',{keep:10});assert.equal(f.p.saveAll(),false);
});
test('repairing real artifact source allows exactly one free draw and persists its cursor before success',t=>{
  const f=fixture(t);f.write('{broken');assert.equal(f.call().res,0);f.write(f.initial);const response=f.call();assert.equal(response.res,1);
  const s=getArtifactSave(f.cold());assert.equal(s.free_used,1);assert.equal(s.total_draws,1);assert.equal(response.left_free_times,2);assert.ok(response.item_list.length>0);
});
for(const cmd of [10006,10007])for(const source of ['warm','cold','pending'])test(`bad artifact search ${source} blocks login ${cmd} before binding/takeover`,async t=>{
  const f=fixture(t),world=f.world,packets:any[]=[],handlers=new Map<number,any>();
  const session=new Session({id:'artifact-new',close(){}} as any,{sendFrame(){}} as any,world);session.account=f.repo.getAccountById(f.p.row.account_id)!;session.state=1;world.addSession(session);
  const old=new Session({id:'artifact-old',close(){}} as any,{sendFrame(){}} as any,world);if(source!=='cold'){old.player=f.p;old.account=session.account;world.addSession(old);world.addOnline(old);}
  if(source==='pending')f.p.set('artifact',{...f.initial,free_used:-1});else f.write('{broken');const before=f.state();new LoginModule().register({on:(id,h)=>handlers.set(id,h)});
  await handlers.get(cmd)({cmd,data:{rid:f.p.rid},world,session,reply:(_cmd:number,value:any)=>packets.push(value)});
  assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/神器/);assert.equal(session.player,null);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:old);assert.deepEqual(f.state(),before);
  if(source==='pending')f.p.set('artifact',f.initial);else f.write(f.initial);
  await handlers.get(cmd)({cmd,data:{rid:f.p.rid},world,session,reply:(_cmd:number,value:any)=>packets.push(value)});assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});

const shiftedDay=(value:string,delta:number)=>new Date(Date.parse(value+'T00:00:00Z')+delta*86400000).toISOString().slice(0,10);
test('due previous-day query is read-only; successful free draw alone persists the legitimate forward reset',t=>{
  const f=fixture(t);f.write({...f.initial,day:shiftedDay(f.initial.day,-1),free_used:3,buy_used:10,total_draws:100});f.reload();
  const before=f.state();assert.equal(f.call(31401).left_free_times,3);assert.deepEqual(f.state().rows,before.rows);assert.equal(f.p.dirtyCount,0);
  assert.equal(f.call().res,1);const saved=getArtifactSave(f.cold());assert.equal(saved.day,f.initial.day);assert.equal(saved.free_used,1);assert.equal(saved.buy_used,0);assert.equal(saved.total_draws,101);
});
test('future saved quota cannot be rewound by query or an attempted draw',t=>{
  const f=fixture(t);f.write({...f.initial,day:shiftedDay(f.initial.day,1),free_used:3,buy_used:10});f.reload();
  assert.equal(f.call(31401).left_free_times,0);const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);
});
test('exhausted free quota reports next daily refresh so the original native client can display compass/paid single',t=>{
  const f=fixture(t);for(let i=0;i<3;i++)assert.equal(f.call().res,1);
  const before=f.state(),panel=f.call(31401),next=new Date();next.setHours(24,0,0,0);
  assert.equal(panel.left_free_times,0);assert.equal(panel.next_free_time,Math.floor(next.getTime()/1000));assert.deepEqual(f.state(),before);
});
test('consumed last compass is published before success so the original search view selects the actual paid confirmation',t=>{
  const f=fixture(t);f.p.set('artifact',{...f.initial,free_used:3});getBag(f.p).items.push({id:1000,base_id:1000240,num:1,bind:1});getBag(f.p).next_id=1001;f.p.markDirty('bag');assert.ok(f.p.flush(true));
  assert.equal(f.call().res,1);const reply=f.packets.findIndex(p=>p.cmd===31402),bag=f.packets.findIndex(p=>p.cmd===17000&&p.data.storagetype===2);
  assert.ok(bag>=0&&bag<reply,'authoritative ordinary bag must precede original R31402 consumer');assert.ok(!f.packets[bag].data.items.some((i:any)=>i.base_id===1000240));
});
test('safe missing legacy search fields project without writes and initialize only on successful draw',t=>{
  const f=fixture(t),legacy={owned:{},metadata:{keep:11}};f.write(legacy);f.reload();
  assert.equal(f.call(31401).left_free_times,3);assert.deepEqual(f.repo.loadModule(f.p.rid,'artifact',null),legacy);assert.equal(f.p.dirtyCount,0);
  assert.equal(f.call().res,1);const saved=f.repo.loadModule<any>(f.p.rid,'artifact',null);assert.equal(saved.free_used,1);assert.equal(saved.total_draws,1);assert.equal(saved.day,f.initial.day);assert.deepEqual(saved.metadata,{keep:11});
});
test('safe lifetime cursor upper boundary cannot overflow even when valid reward delivery would succeed',t=>{
  const f=fixture(t);f.p.set('artifact',{...f.initial,total_draws:Number.MAX_SAFE_INTEGER});assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
for(const at of [1,2,3])test(`partial search write ${at} restores quota, cursor, assets and unrelated pending state before retry`,t=>{
  const f=fixture(t);f.p.set('proof',{keep:12});const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===at)throw Error('artifact-search-write');};assert.equal(f.call().res,0);assert.equal(writes,at);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
  f.repo.saveModule=save;assert.equal(f.call().res,1);assert.equal(getArtifactSave(f.cold()).free_used,1);assert.equal(getArtifactSave(f.cold()).total_draws,1);assert.deepEqual(f.repo.loadModule(f.p.rid,'proof',null),{keep:12});
});
test('day and source guards allow only due resets, preserve lifetime progress and accept unknown metadata',()=>{
  const today='2026-11-11',previous={day:today,free_used:3,buy_used:10,total_draws:100,metadata:{x:1}};
  for(const after of [{...previous,free_used:2},{...previous,buy_used:9},{...previous,total_draws:99},{...previous,day:'2026-11-10'},{...previous,day:'2026-11-12',free_used:0},{...previous,day:undefined}])assert.throws(()=>assertArtifactSearchSave(after,previous,today));
  const yesterday={...previous,day:'2026-11-10'};assert.doesNotThrow(()=>assertArtifactSearchSave({...previous,free_used:0,buy_used:0},yesterday,today));
  assert.throws(()=>assertArtifactSearchSave({...previous,free_used:0,buy_used:0,total_draws:99},yesterday,today));
  assert.doesNotThrow(()=>assertArtifactSearchSave({owned:{},metadata:{retired:true}},undefined,today));
});
for(const source of ['sql','pending'])for(const bad of [{owned:null},{owned:{13020010:-1}},{progress:[]},{equips:{1:{id:'13020010',help_id:0}}}])test(`search cannot normalize corrupt ${source} shared inventory ${JSON.stringify(bad)}`,t=>{
  const f=fixture(t),broken={...f.initial,...bad};if(source==='sql')f.write(broken);else f.p.set('artifact',broken);
  const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
test('explicit administrator quota reset preserves lifetime progress, restores ordinary rollback guard and retries after failed SQL',t=>{
  const f=fixture(t);f.p.set('artifact',{...f.initial,free_used:3,buy_used:10,total_draws:15});assert.ok(f.p.flush(true));f.p.set('proof',{keep:15});const before=f.state(),save=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{save(...args);throw Error('admin-reset');};assert.throws(()=>resetArtifactSearchQuota(f.p));assert.deepEqual(f.state(),before);
  f.repo.saveModule=save;resetArtifactSearchQuota(f.p);let current=getArtifactSave(f.cold());assert.equal(current.free_used,0);assert.equal(current.buy_used,0);assert.equal(current.total_draws,15);
  assert.equal(f.call().res,1);current=getArtifactSave(f.p);current.free_used=0;f.p.markDirty('artifact');assert.equal(f.p.flush(true),false);assert.equal(getArtifactSave(f.cold()).free_used,1);
});
