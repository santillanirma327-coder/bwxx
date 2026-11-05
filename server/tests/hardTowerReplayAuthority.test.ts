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

function fixture(t:any){
  const db=new Db(':memory:');t.after(()=>db.close());const repo=new Repo(db),data=new GameData('data/config'),account=repo.findOrCreateAccount({account:'hard-replay',zoneId:1});
  const row=repo.createRole({accountId:account.id,zoneId:1,name:'困难战报来源',lev:200,career:0,sex:1,realm:0,gold:0});let p=new Player(repo,row);
  const record=(index:number)=>({type:32,record_type:18,hardTower:{stageId:21,index},role_list:[{id:row.rid},{id:0}],round_list:[{}]});
  const ids=[repo.insertBattleRecord(1,row.rid,record(1)),repo.insertBattleRecord(1,row.rid,record(2))];
  const good={hard_pass:20,day:'2026-11-06',free_used:2,buy:1,buy_used:1,draws:[20],emb:{},battle:{id:21,record_ids:ids,played:[]},metadata:{keep:7}};
  p.set('wallet',{res:{'-3':600}});p.set('rgman',structuredClone(good));assert.ok(p.flush(true));getRgmanSave(p);
  const handlers=new Map<number,any>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1793899000,log:{info(){},error(){}},getOnline(){}};
  const session:any={get player(){return p;},send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};new RgmanModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  return{db,repo,world,packets,good,ids,record,get p(){return p;},cold(){p=new Player(repo,repo.getRole(row.rid)!);},
    write:(value:unknown)=>db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(value),row.rid,'rgman'),
    sql:()=>db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',row.rid),
    call:(cmd=11312,args:any={id:21,index:1})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});return packets.findLast(v=>v.cmd===cmd)?.data;}};
}
const invalid=[{battle:null},{battle:[]},{battle:{id:'21',record_ids:[1,2],played:[]}},{battle:{id:1201,record_ids:[1,2],played:[]}},{battle:{id:21,record_ids:[1,1],played:[]}},{battle:{id:21,record_ids:[0,2],played:[]}},{battle:{id:21,record_ids:['1',2],played:[]}},{battle:{id:21,record_ids:[1],played:[]}},{battle:{id:21,record_ids:[1,2],played:null}},{battle:{id:21,record_ids:[1,2],played:[2]}},{battle:{id:21,record_ids:[1,2],played:[1,1]}},{records:null},{records:[]},{records:{'01':{record_ids:[1,2],fc:1}}},{records:{21:{record_ids:[1,2],fc:1}}},{records:{20:{record_ids:[1,1],fc:1}}},{records:{20:{record_ids:[1,2],fc:'1'}}}];
for(const source of ['warm','cold','pending'])for(const patch of invalid)test(`hard replay rejects ${source} ${JSON.stringify(patch)} before playback or overwrite`,t=>{
  const f=fixture(t);if(source==='pending')f.p.set('rgman',{...f.good,...patch});else{f.write({...f.good,...patch});if(source==='cold')f.cold();}
  const before=f.sql(),pending=structuredClone(f.p.read('rgman'));assert.equal(f.call().res,0);assert.ok(!f.packets.some(p=>p.cmd===14002));assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('rgman'),pending);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});
test('newer SQL battle references and played confirmation cannot be overwritten by stale cache',t=>{
  const f=fixture(t),ids=[f.repo.insertBattleRecord(1,f.p.rid,f.record(1)),f.repo.insertBattleRecord(1,f.p.rid,f.record(2))];
  for(const battle of [{...f.good.battle,record_ids:ids},{...f.good.battle,played:[1]}]){
    f.write({...f.good,battle});const before=f.sql();assert.equal(f.call(11307,{is_hard:1}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.saveAll(),false);
  }
});
test('first scene confirmation is durable before success; partial save refuses playback then retry persists once',t=>{
  const f=fixture(t),before=f.sql(),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{write(...args);if(args[1]==='rgman')throw Error('scene-partial');};
  assert.equal(f.call(11305,{id:21,index:1}).res,0);assert.ok(!f.packets.some(p=>p.cmd===14002));assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read<any>('rgman').battle.played,[]);f.repo.saveModule=write;
  assert.equal(f.call(11305,{id:21,index:1}).res,1);assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'rgman',null).battle.played,[1]);f.cold();assert.equal(f.call(11305,{id:21,index:1}).res,1);assert.ok(!f.packets.some(p=>p.cmd===14002));
});
for(const patch of [{type:1},{role_list:[{id:999},{id:0}]},{hardTower:{stageId:20,index:1}},{hardTower:{stageId:21,index:2}},{round_list:[]}])test('original playback refuses wrong record owner/mode/stage/scene '+JSON.stringify(patch),t=>{
  const f=fixture(t);f.db.run('UPDATE battle_record SET data=? WHERE id=?',JSON.stringify({...f.record(1),...patch}),f.ids[0]);const before=f.sql();assert.equal(f.call().res,0);assert.ok(!f.packets.some(p=>p.cmd===14002));assert.deepEqual(f.sql(),before);
});
test('replay also checks SQL record ownership and refuses malformed record JSON',t=>{
  const f=fixture(t);f.db.run('UPDATE battle_record SET rid=? WHERE id=?',999,f.ids[0]);assert.equal(f.call().res,0);assert.ok(!f.packets.some(p=>p.cmd===14002));
  f.db.run('UPDATE battle_record SET rid=?,data=? WHERE id=?',f.p.rid,'{',f.ids[0]);assert.equal(f.call().res,0);assert.ok(!f.packets.some(p=>p.cmd===14002));
});
test('genuine legacy record without new provenance replays read-only and current metadata keeps mode16',t=>{
  const f=fixture(t);const legacy:any=f.record(1);delete legacy.hardTower;f.db.run('UPDATE battle_record SET data=? WHERE id=?',JSON.stringify(legacy),f.ids[0]);const before=f.sql();
  for(let n=0;n<2;n++){assert.equal(f.call().res,1);assert.equal(f.packets.find(p=>p.cmd===14002)?.data.record_type,16);assert.deepEqual(f.sql(),before);}
});
test('historical clear references and capacity cannot be removed or changed by unrelated saves',t=>{
  const f=fixture(t),save={...f.good,records:{20:{record_ids:f.ids,fc:100}}};f.write(save);f.p.set('rgman',structuredClone(save));getRgmanSave(f.p);
  const before=f.sql();for(const records of [{},{20:{record_ids:[2,1],fc:100}},{20:{record_ids:f.ids,fc:101}}])assert.throws(()=>f.repo.saveModule(f.p.rid,'rgman',{...save,records}),/困难塔战报/);
  assert.deepEqual(f.sql(),before);
});
test('a later complete settlement gets larger IDs and preserves historical clears',t=>{
  const f=fixture(t),ids=[f.repo.insertBattleRecord(1,f.p.rid,f.record(1)),f.repo.insertBattleRecord(1,f.p.rid,f.record(2))];
  const next={...f.good,hard_pass:21,battle:{id:21,record_ids:ids,played:[]},records:{21:{record_ids:ids,fc:100}}};f.repo.saveModule(f.p.rid,'rgman',next);f.cold();assert.equal(f.call().res,1);assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'rgman',null),next);
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`bad hard replay rejects login/takeover ${source}/${cmd}, repair retries`,async t=>{
  const f=fixture(t),world=new World(f.world.deps),packets:any[]=[],handlers=new Map<number,any>();
  const session=new Session({id:'hard-replay-new',close(){}} as any,{sendFrame(){}} as any,world);session.account=f.repo.getAccountById(f.p.row.account_id)!;session.state=1;world.addSession(session);
  const old=new Session({id:'hard-replay-old',close(){}} as any,{sendFrame(){}} as any,world);
  if(source!=='cold'){old.player=f.p;old.account=session.account;world.addSession(old);world.addOnline(old);}
  if(source==='pending')f.p.set('rgman',{...f.good,battle:null});else f.write({...f.good,battle:null});const before=f.sql();
  new LoginModule().register({on:(id,h)=>handlers.set(id,h)});const ctx:any={cmd,data:{rid:f.p.rid},world,session,reply:(_id:number,value:any)=>packets.push(value)};
  await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/困难塔战报/);assert.equal(session.player,null);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:old);assert.deepEqual(f.sql(),before);
  if(source==='pending')f.p.set('rgman',structuredClone(f.good));else f.write(f.good);await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
