import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RgmanModule,getRgmanSave} from '../src/game/modules/rgman.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {countItem} from '../src/game/services/item.ts';
import {World} from '../src/game/world.ts';
import {Session} from '../src/game/session.ts';
import {LoginModule} from '../src/game/modules/login.ts';

function fixture(t:any){
  const db=new Db(':memory:');t.after(()=>db.close());const repo=new Repo(db),data=new GameData('data/config'),account=repo.findOrCreateAccount({account:'hard-progress',zoneId:1});
  const row=repo.createRole({accountId:account.id,zoneId:1,name:'困难通关来源',lev:200,career:0,sex:1,realm:0,gold:0});let p=new Player(repo,row);
  const good={hard_pass:20,day:'2026-11-06',free_used:2,buy:1,buy_used:1,draws:[10],emb:{44:{1:1}},metadata:{keep:7}};
  p.set('wallet',{res:{'-3':600}});p.set('rgman',structuredClone(good));assert.ok(p.flush(true));getRgmanSave(p);
  const handlers=new Map<number,any>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1793899000,log:{info(){},error(){}},getOnline(){}};
  const session:any={get player(){return p;},send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};new RgmanModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  return{db,repo,world,packets,good,get p(){return p;},cold(){p=new Player(repo,repo.getRole(row.rid)!);},
    write:(value:unknown)=>db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(value),row.rid,'rgman'),
    sql:()=>db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',row.rid),
    call:(cmd=11308,args:any={is_hard:1,id:20})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});return packets.findLast(v=>v.cmd===cmd)?.data;}};
}
for(const source of ['warm','cold','pending'])for(const bad of [{hard_pass:'20'},{hard_pass:null},{hard_pass:-1},{hard_pass:20.5},{hard_pass:1201},{draws:null},{draws:{}},{draws:'10'},{draws:[10,10]},{draws:['10']},{draws:[11]},{draws:[30]},{draws:[10.5]}])test(`hard progress rejects ${source} ${JSON.stringify(bad)} before reward or normalization`,t=>{
  const f=fixture(t);if(source==='pending')f.p.set('rgman',{...f.good,...bad});else{f.write({...f.good,...bad});if(source==='cold')f.cold();}
  const before=f.sql(),pending=structuredClone(f.p.read('rgman'));assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('rgman'),pending);assert.ok(!f.packets.some(p=>p.cmd===17021));assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});
for(const source of ['warm','pending'])for(const newer of [{hard_pass:21},{draws:[10,20]}])test(`older ${source} progress cannot erase durable ${JSON.stringify(newer)}`,t=>{
  const f=fixture(t);f.write({...f.good,...newer});if(source==='pending')f.p.set('rgman',structuredClone(f.good));const before=f.sql();assert.equal(f.call(11307,{is_hard:1,buy_type:0}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});
test('legitimate milestone claim grants exact500 training items once, cold retry does not grant again',t=>{
  const f=fixture(t);assert.equal(f.call().res,1);assert.equal(countItem(f.p,1000151),500);assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'rgman',null).draws,[10,20]);f.cold();const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.equal(countItem(f.p,1000151),500);
});
test('partial claim write restores exact progress and bag before retry grants once',t=>{
  const f=fixture(t),before=f.sql(),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{write(...args);if(args[1]==='rgman')throw Error('claim-partial');};
  assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.read('bag'),undefined);assert.deepEqual(f.p.read<any>('rgman').draws,[10]);f.repo.saveModule=write;
  assert.equal(f.call().res,1);assert.equal(countItem(f.p,1000151),500);assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'rgman',null).draws,[10,20]);
});
for(const legacy of [{},{hard_pass:0},{hard_pass:20}])test('missing old progress fields remain readable without write, then explicit entry initializes '+JSON.stringify(legacy),t=>{
  const f=fixture(t);f.write({...legacy,metadata:{keep:7}});f.cold();const before=f.sql();getRgmanSave(f.p);assert.deepEqual(f.sql(),before);
  const r=f.call(11301,{is_hard:1});assert.equal(r.id,(legacy.hard_pass??0)+1);assert.deepEqual(f.p.read<any>('rgman').draws,[]);assert.deepEqual(f.p.read<any>('rgman').metadata,{keep:7});assert.ok(f.p.flush(true));
});
test('later daily quota reset never permits permanent floor or claimed history rollback',t=>{
  const f=fixture(t);f.write({...f.good,hard_pass:21,draws:[10,20]});f.p.set('rgman',{...f.good,day:'2026-11-07',free_used:0,buy:0,buy_used:0});const before=f.sql();
  assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.saveAll(),false);
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`invalid permanent progress rejects login/takeover ${source}/${cmd}, repair retries`,async t=>{
  const f=fixture(t),world=new World(f.world.deps),packets:any[]=[],handlers=new Map<number,any>();
  const session=new Session({id:'hard-progress-new',close(){}} as any,{sendFrame(){}} as any,world);session.account=f.repo.getAccountById(f.p.row.account_id)!;session.state=1;world.addSession(session);
  const old=new Session({id:'hard-progress-old',close(){}} as any,{sendFrame(){}} as any,world);
  if(source!=='cold'){old.player=f.p;old.account=session.account;world.addSession(old);world.addOnline(old);}
  if(source==='pending')f.p.set('rgman',{...f.good,draws:[30]});else f.write({...f.good,draws:[30]});const before=f.sql();
  new LoginModule().register({on:(id,h)=>handlers.set(id,h)});const ctx:any={cmd,data:{rid:f.p.rid},world,session,reply:(_id:number,value:any)=>packets.push(value)};
  await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/困难塔通关/);assert.equal(session.player,null);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:old);assert.deepEqual(f.sql(),before);
  if(source==='pending')f.p.set('rgman',structuredClone(f.good));else f.write(f.good);await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
