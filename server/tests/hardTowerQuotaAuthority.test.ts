import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RgmanModule,getRgmanSave} from '../src/game/modules/rgman.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {World} from '../src/game/world.ts';
import {Session} from '../src/game/session.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {assertHardTowerQuotaState,hardTowerQuotaLimits} from '../src/game/services/hardTowerQuotaStateValidation.ts';

function fixture(t:any){
  const db=new Db(':memory:');t.after(()=>db.close());const repo=new Repo(db),data=new GameData('data/config'),account=repo.findOrCreateAccount({account:'hard-quota',zoneId:1});
  const row=repo.createRole({accountId:account.id,zoneId:1,name:'困难次数来源',lev:200,career:0,sex:1,realm:0,gold:0});let now=1793899000,p=new Player(repo,row,()=>now);
  const good={hard_pass:20,day:'2026-11-06',free_used:2,buy:1,buy_used:1,draws:[20],emb:{44:{1:1}},metadata:{keep:7}};
  p.set('wallet',{res:{'-3':600}});p.set('rgman',structuredClone(good));assert.ok(p.flush(true));getRgmanSave(p);
  const handlers=new Map<number,any>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},error(){}},getOnline(){}};
  const session:any={get player(){return p;},send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};new RgmanModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  return{db,repo,world,packets,good,get p(){return p;},cold(){p=new Player(repo,repo.getRole(row.rid)!,()=>now);},setNow:(n:number)=>{now=n;},
    write:(value:unknown)=>db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(value),row.rid,'rgman'),
    sql:()=>db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',row.rid),
    call:(cmd=11307,args:any={is_hard:1,buy_type:0})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});return packets.findLast(v=>v.cmd===cmd)?.data;}};
}
for(const source of ['warm','cold','pending'])for(const bad of [{free_used:-1},{free_used:'2'},{free_used:3},{buy:-1},{buy:1.5},{buy:'1'},{buy:4},{buy_used:-1},{buy_used:2},{buy_used:null},{day:'2026-02-30'},{day:'bad'},{day:null}])test(`hard quota rejects ${source} ${JSON.stringify(bad)} before charge or overwrite`,t=>{
  const f=fixture(t);if(source==='pending')f.p.set('rgman',{...f.good,...bad});else{f.write({...f.good,...bad});if(source==='cold')f.cold();}
  const before=f.sql(),pending=structuredClone(f.p.read('rgman'));assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('rgman'),pending);
  assert.ok(!f.packets.some(p=>[11301,17021].includes(p.cmd)));f.p.set('unrelated',{keep:7});assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});
for(const change of [{free_used:2,buy:2,buy_used:1},{free_used:2,buy:2,buy_used:2},{day:'2026-11-07'}])test('newer SQL quota cannot be overwritten by stale cache '+JSON.stringify(change),t=>{
  const f=fixture(t);f.write({...f.good,...change});const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.saveAll(),false);
});
for(const value of [null,[],false,'broken'])test('whole hard quota save refuses '+JSON.stringify(value),t=>{
  const f=fixture(t);f.write(value);const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.throws(()=>getRgmanSave(f.p),/困难塔次数/);assert.equal(f.p.saveAll(),false);
});
test('invalid JSON cannot be hidden by a warm quota cache or overwritten by background save',t=>{
  const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{',f.p.rid,'rgman');const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});
for(const legacy of [{},{day:''},{day:'2026-11-6'}])test('missing legacy quotas initialize only at explicit world entry '+JSON.stringify(legacy),t=>{
  const f=fixture(t);f.write({...legacy,hard_pass:20,draws:[20],emb:{},metadata:{keep:7}});f.cold();const before=f.sql();getRgmanSave(f.p);assert.deepEqual(f.sql(),before);
  assert.equal(f.call().res,1);const s=f.repo.loadModule<any>(f.p.rid,'rgman',null);assert.equal(s.free_used,0);assert.equal(s.buy,1);assert.equal(s.buy_used,0);assert.equal(s.day,'2026-11-06');assert.deepEqual(s.metadata,{keep:7});
});
test('world quota maxima remain installed after a pure reader and allow configured counts',t=>{
  const f=fixture(t);f.world.deps.data.sheet<any>('dungeon_data','typeConfig')['1'].count=4;
  f.world.deps.data.sheet<any>('hard_tower_data','4')['4']={times:4,gold:80};assertHardTowerQuotaState(f.p,hardTowerQuotaLimits(f.world.deps.data));getRgmanSave(f.p);
  assert.throws(()=>f.repo.saveModule(f.p.rid,'rgman',{...f.good,free_used:5}),/困难塔次数/);
  f.repo.saveModule(f.p.rid,'rgman',{...f.good,free_used:4,buy:4,buy_used:2});f.cold();assert.equal(f.call().res,0); // all four configured purchase tiers already bought
});
test('later Shanghai day legally resets quotas and rollback cannot reset twice',t=>{
  const f=fixture(t);f.setNow(Date.parse('2026-11-07T00:00:00+08:00')/1000);assert.equal(f.call().res,1);assert.equal(f.repo.loadModule<any>(f.p.rid,'rgman',null).buy,1);
  f.setNow(Date.parse('2026-11-06T12:00:00+08:00')/1000);assert.equal(f.call().res,1);assert.equal(f.repo.loadModule<any>(f.p.rid,'rgman',null).buy,2);assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-3'],550);
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`bad hard quota rejects login binding and takeover ${source}/${cmd}, repair retries`,async t=>{
  const f=fixture(t),world=new World(f.world.deps),packets:any[]=[],handlers=new Map<number,any>();
  const session=new Session({id:'hard-quota-new',close(){}} as any,{sendFrame(){}} as any,world);session.account=f.repo.getAccountById(f.p.row.account_id)!;session.state=1;world.addSession(session);
  const old=new Session({id:'hard-quota-old',close(){}} as any,{sendFrame(){}} as any,world);
  if(source!=='cold'){old.player=f.p;old.account=session.account;world.addSession(old);world.addOnline(old);}
  if(source==='pending')f.p.set('rgman',{...f.good,buy:'1'});else f.write({...f.good,buy:'1'});
  const before=f.sql();new LoginModule().register({on:(id,h)=>handlers.set(id,h)});const ctx:any={cmd,data:{rid:f.p.rid},world,session,reply:(_id:number,value:any)=>packets.push(value)};
  await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/困难塔次数/);assert.equal(session.player,null);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:old);assert.deepEqual(f.sql(),before);
  if(source==='pending')f.p.set('rgman',structuredClone(f.good));else f.write(f.good);await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
for(const cmd of [11301,11302,11303,11304,11305,11306,11308,11309,11310,11312])test('all hard entries reject bad source before default panels or replay '+cmd,t=>{
  const f=fixture(t);f.write({...f.good,buy:'1'});const before=f.sql(),r=f.call(cmd,{is_hard:1,id:20,index:1,list:[]});
  if([11301,11302,11303,11310].includes(cmd))assert.equal(r,undefined);else assert.equal(r.res,0);
  assert.deepEqual(f.sql(),before);assert.ok(!f.packets.some(p=>[14002,17021].includes(p.cmd)));assert.equal(f.p.saveAll(),false);
});
