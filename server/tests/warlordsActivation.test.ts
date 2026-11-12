/** Original local tournament default-chain contracts: initially red while the eleven receives are absent. */
import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';import {readFileSync} from 'node:fs';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {createModules} from '../src/game/modules/index.ts';
import {createHero} from '../src/game/services/heroState.ts';import {encodeFrame} from '../src/net/codec.ts';
const data=new GameData('data/config'),schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
const originalReceives=[14241,14242,14243,14244,14245,14246,14247,14248,14249,14253,14254];
function fixture(t:TestContext){
  const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=Date.parse('2026-11-12T21:00:00+08:00')/1000;
  const a=repo.findOrCreateAccount({account:'local-warlords-default',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'逐鹿真实角色',lev:200,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('hero',{heroes:[createHero(105010,1,40,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':10000}});p.set('bag',{next_id:1,items:[]});assert.ok(p.flush(true));
  const modules=createModules(),packets:any[]=[],handlers=new Map<number,any>(),owners=new Map<number,string[]>(),world:any={deps:{...WORLD_DEPS(data),repo,config:{zoneId:1,platform:'warlords-test',openTime:now-86400,worldLevel:200}},modules,now:()=>now,log:{info(){},warn(){},error(){},debug(){}},getOnline(){},invalidateRank(){}};
  const session:any={world,player:p,send(cmd:number,value:any){if(cmd>=14240&&cmd<=14254&&schemas[cmd])encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({cmd,data:structuredClone(value)});}};
  for(const m of modules)m.register({on:(cmd,h)=>{owners.set(cmd,[...(owners.get(cmd)??[]),m.name]);handlers.set(cmd,h);}});
  return{db,repo,p,world,modules,owners,packets,clock:(value:number)=>{now=value;},sql:()=>({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),global:db.all('SELECT * FROM global_kv ORDER BY k'),records:db.all('SELECT * FROM battle_record ORDER BY id'),mails:db.all('SELECT * FROM mail ORDER BY id')}),
    call(cmd:number,args:any={}){packets.length=0;handlers.get(cmd)?.({world,session,cmd,data:args,reply:(id:number,v:any)=>session.send(id,v)});return packets.findLast(p=>p.cmd===cmd)?.data;}};
}
test('default local tournament owns eleven original receives once, leaves ranked/cross routes intact and never registers pushes',t=>{
  const f=fixture(t);assert.equal(f.modules.filter(m=>m.name==='warlords').length,1);for(const cmd of originalReceives)assert.deepEqual(f.owners.get(cmd),['warlords']);
  for(const cmd of [14240,14250,14251,14252])assert.equal(f.owners.has(cmd),false);assert.equal(f.owners.has(14271),false);assert.deepEqual(f.owners.get(14301),['kfLol']);assert.deepEqual(f.owners.get(14009),['battleRecords']);
});
test('default pristine tournament standings are truthful empty and do not create players, global seasons, bots or unrelated pending writes',t=>{
  // Original WarlMainUi opens an old-result popup on0; pristine/no prior result must use1.
  const f=fixture(t);f.p.set('unrelated',{pending:46});const before=f.sql();assert.deepEqual(f.call(14246),{rank:0,max_rank:0,worship:0,top_list:[],is_recent_record:1});assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,1);
});
test('default original Thursday21 opening stays closed before three server days and the status query is read-only',t=>{
  const f=fixture(t),before=f.sql(),panel=f.call(14241);assert.ok(panel,'Original status must reply');assert.equal(panel.status,2);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,0);
});
test('default real owned tournament formation is durable before success without changing main formation or unrelated pending modules',t=>{
  const f=fixture(t);f.p.set('unrelated',{pending:53});const main=structuredClone(f.p.read('formation')),wallet=f.repo.loadModule(f.p.rid,'wallet',undefined),reply=f.call(14253,{list:[{pos:2,id:1}]});assert.equal(reply?.res,1);
  assert.ok(f.repo.loadModule(f.p.rid,'warlords',undefined));assert.deepEqual(f.p.read('formation'),main);assert.deepEqual(f.repo.loadModule(f.p.rid,'wallet',undefined),wallet);assert.equal(f.repo.loadModule(f.p.rid,'unrelated',undefined),undefined);assert.equal(f.p.dirtyCount,1);
});
test('default guess outside an actual started tournament rejects without coins, payout, fabricated opponent or a new save',t=>{
  const f=fixture(t),before=f.sql(),reply=f.call(14245,{id:BigInt(f.p.rid),num:100});assert.equal(reply?.res,0);assert.deepEqual(f.sql(),before);assert.ok(!f.packets.some(p=>[14252,17021,14002].includes(p.cmd)));
});
test('default history for a real nonparticipant is empty and cannot create a battle or pretend replay success',t=>{
  const f=fixture(t),before=f.sql();assert.deepEqual(f.call(14248,{stage:1,role_id:BigInt(f.p.rid)}),{his_list:[]});assert.deepEqual(f.sql(),before);assert.ok(!f.packets.some(p=>p.cmd===14002));
});
