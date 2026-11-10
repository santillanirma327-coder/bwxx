import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ArtifactModule,getArtifactSave} from '../src/game/modules/artifact.ts';
import {todayKey} from '../src/game/services/artifactState.ts';
import {resetArtifactSearchQuota} from '../src/game/services/artifactSearchStateValidation.ts';
import {getBag} from '../src/game/services/item.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const midnight=Date.parse('2026-11-12T00:00:00+08:00')/1000;
function fixture(t:TestContext,initial:Record<string,unknown>={}){
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),world=new World({...WORLD_DEPS(data),repo});
  let now=midnight-1;world.now=()=>now;t.after(()=>{world.stop();db.close();});
  const a=repo.findOrCreateAccount({account:'artifact-world-clock',zoneId:1});
  let p=world.createPlayer(repo.createRole({accountId:a.id,zoneId:1,name:'搜寻日界',lev:160,career:0,sex:1,realm:0,gold:0}));
  p.set('wallet',{res:{'-3':6000}});getBag(p);
  p.set('artifact',{day:'2026-11-11',free_used:3,buy_used:10,total_draws:100,next_free_time:0,active:0,owned:{},metadata:{keep:1},...initial});
  assert.ok(p.flush(true));const packets:any[]=[],handlers=new Map<number,any>();new ArtifactModule().register({on:(id,h)=>handlers.set(id,h)});
  const state=()=>structuredClone({rows:db.all('SELECT * FROM role_module ORDER BY module'),role:db.all('SELECT * FROM role'),dirty:p.dirtyCount,artifact:p.peek('artifact'),wallet:p.peek('wallet'),bag:p.peek('bag')});
  const call=(cmd=31401,args:any={type:1,times:1})=>{packets.length=0;const session:any={player:p,world,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};handlers.get(cmd)({cmd,data:args,world,session});return packets.findLast(r=>r.cmd===cmd)?.data;};
  return {db,repo,world,data,get p(){return p;},packets,call,state,clock(n:number){now=n;},reload(){p=world.createPlayer(repo.getRole(p.rid)!);},saved:()=>repo.loadModule<any>(p.rid,'artifact',null)};
}

for(const tz of ['UTC','America/Los_Angeles','Asia/Shanghai'])test(`Shanghai artifact day is independent of host TZ=${tz}`,()=>{
  const before=process.env.TZ;try{process.env.TZ=tz;assert.equal(todayKey((midnight-1)*1000),'2026-11-11');assert.equal(todayKey(midnight*1000),'2026-11-12');}finally{if(before===undefined)delete process.env.TZ;else process.env.TZ=before;}
});
test('new artifact defaults use owning World clock rather than host date',t=>{
  const f=fixture(t);f.db.run("DELETE FROM role_module WHERE rid=? AND module='artifact'",f.p.rid);f.clock(midnight+86400);f.reload();assert.equal(getArtifactSave(f.p).day,'2026-11-13');
});
test('readonly query projects one Shanghai rollover with a future refresh and no dirty or SQL changes',t=>{
  const f=fixture(t);assert.equal(f.call().next_free_time,midnight);const before=f.state();f.clock(midnight);
  const r=f.call();assert.equal(r.left_free_times,3);assert.equal(r.left_buy_times,10);assert.deepEqual(f.state(),before);
});
test('successful midnight draw persists a single reset and retains lifetime RNG and metadata',t=>{
  const f=fixture(t);f.clock(midnight);assert.equal(f.call(31402).res,1);assert.equal(f.saved().day,'2026-11-12');assert.equal(f.saved().free_used,1);assert.equal(f.saved().buy_used,0);assert.equal(f.saved().total_draws,101);assert.deepEqual(f.saved().metadata,{keep:1});
  assert.equal(f.call(31402).res,1);assert.equal(f.saved().free_used,2);assert.equal(f.saved().total_draws,102);
});
test('world rollback keeps future-day consumption and computes refresh after that saved day',t=>{
  const f=fixture(t);f.clock(midnight);for(let i=0;i<3;i++)assert.equal(f.call(31402).res,1);f.clock(midnight-3600);
  const before=f.state(),r=f.call();assert.equal(r.left_free_times,0);assert.equal(r.next_free_time,midnight+86400);assert.deepEqual(f.state(),before);
  assert.equal(f.call(31402).res,1);assert.equal(f.saved().free_used,3);assert.equal(f.saved().buy_used,1);assert.equal(f.saved().day,'2026-11-12');
  f.clock(midnight+1);assert.equal(f.call().left_free_times,0);assert.equal(f.call().left_buy_times,9);
});
for(const writeAt of [1,2,3])test(`midnight SQL failure ${writeAt} cannot publish or persist a partial quota reset`,t=>{
  const f=fixture(t);f.clock(midnight);const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===writeAt)throw Error('world-clock-write');};assert.equal(f.call(31402).res,0);assert.equal(writes,writeAt);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
  f.repo.saveModule=save;assert.equal(f.call(31402).res,1);assert.equal(f.saved().free_used,1);assert.equal(f.saved().total_draws,101);
});
for(const freshRepo of [false,true])test(`background day transition uses world clock with freshRepo=${freshRepo}`,t=>{
  const f=fixture(t),repo=freshRepo?new Repo(f.db):f.repo,p=new Player(repo,repo.getRole(f.p.rid)!,()=>f.world.now());
  f.clock(midnight);p.set('artifact',{...f.saved(),day:'2026-11-12',free_used:1,buy_used:0,total_draws:101});assert.ok(p.saveAll());assert.equal(f.saved().free_used,1);
  f.clock(midnight-1);const before=f.saved();p.set('artifact',{...before,day:'2026-11-11',free_used:0});assert.equal(p.saveAll(),false);assert.deepEqual(f.saved(),before);
});
test('a cold default-clock Player cannot overwrite an established repository world clock',t=>{
  const f=fixture(t);f.call();new Player(f.repo,f.repo.getRole(f.p.rid)!);f.clock(midnight);f.p.set('artifact',{...f.saved(),day:'2026-11-12',free_used:1,buy_used:0,total_draws:101});assert.ok(f.p.saveAll());
});
test('dismantle entry cannot replace the clock-aware save validator',t=>{
  const f=fixture(t);assert.equal(f.call(31305,{list:[{id:13020010}]}).res,0);f.clock(midnight);f.p.set('artifact',{...f.saved(),day:'2026-11-12',free_used:1,buy_used:0,total_draws:101});assert.ok(f.p.saveAll());
});
test('missing legacy date initializes without erasing existing usage or lifetime progress',t=>{
  const f=fixture(t,{day:undefined,free_used:2,buy_used:8});f.clock(midnight);const before=f.state();assert.equal(f.call().left_free_times,1);assert.deepEqual(f.state(),before);
  assert.equal(f.call(31402).res,1);assert.equal(f.saved().day,'2026-11-12');assert.equal(f.saved().free_used,3);assert.equal(f.saved().buy_used,8);assert.equal(f.saved().total_draws,101);
});
test('explicit admin reset follows world day and restores normal source protection',t=>{
  const f=fixture(t);f.clock(midnight);resetArtifactSearchQuota(f.p);assert.equal(f.saved().day,'2026-11-12');assert.equal(f.saved().free_used,0);assert.equal(f.saved().total_draws,100);
  assert.equal(f.call(31402).res,1);const before=f.saved();f.p.set('artifact',{...before,free_used:0});assert.equal(f.p.saveAll(),false);assert.deepEqual(f.saved(),before);
});
