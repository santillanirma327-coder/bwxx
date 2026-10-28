import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {HangupModule,getHangup} from '../src/game/modules/hangup.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const source=new GameData('data/config');
function fixture(t:TestContext,cur=21){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
 const account=repo.findOrCreateAccount({account:'hangup-stage',zoneId:1});
 let player=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'阶段奖励',lev:200,career:1,sex:1,realm:1,gold:0}),()=>1800000000);
 const data=Object.create(source) as GameData,packets:{cmd:number;data:any}[]=[],handlers=new Map<number,Function>();
 const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1800000000,log:{info(){},warn(){},error(){}},getOnline(){return session;},invalidateRank(){}};
 const session:any={world,get player(){return player;},send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}};
 new HangupModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const seed=()=>{const s=getHangup(player);s.cur_id=cur;s.last_time=world.now();player.markDirty('hangup');assert.ok(player.flush(true));};
 const call=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)!({world,session,cmd,data:args,reply:session.send});return packets.findLast(p=>p.cmd===cmd)?.data;};
 const state=()=>structuredClone({row:player.row,dirty:player.dirtyCount,modules:Object.fromEntries(['hangup','bag','wallet','pending'].map(k=>[k,player.read(k)])),sql:db.all('SELECT * FROM role_module ORDER BY module'),roles:db.all('SELECT * FROM role')});
 const count=(id:number)=>player.read<{items:{base_id:number;num:number}[]}>('bag')?.items.filter(i=>i.base_id===id).reduce((n,i)=>n+i.num,0)??0;
 return {db,repo,data,world,packets,seed,call,state,count,get p(){return player;},cold(){player=new Player(repo,repo.getRole(player.rid)!,()=>world.now());}};
}

test('stage20 banner cannot be claimed while stage20 is still the current challenge',t=>{
 const f=fixture(t,20);f.seed();const before=f.state();assert.equal(f.call(14109).res,0);assert.deepEqual(f.state(),before);
});
test('an ineligible first banner request leaves missing modules and pending saves untouched',t=>{
 const f=fixture(t);f.p.set('pending',{keep:7});const before=f.state();assert.equal(f.call(14109).res,0);assert.deepEqual(f.state(),before);
});
test('banner20 grants only its displayed ten tickets and persists the actual marker immediately',t=>{
 const f=fixture(t);f.seed();const r=f.call(14109);assert.equal(r.res,1);assert.equal(r.id,20);assert.equal(f.count(1000080),10);assert.equal(f.count(5002010),0);assert.equal(f.count(5002040),0);f.cold();assert.equal(getHangup(f.p).his_ext_id,20);assert.equal(f.count(1000080),10);
 const before=f.state();assert.equal(f.call(14109).res,0);assert.deepEqual(f.state(),before);
});
for(const order of [[14104,14109],[14109,14104]])test('ordinary and banner rewards remain distinct in order '+order.join('/'),t=>{
 const f=fixture(t);f.seed();for(const cmd of order)assert.equal(f.call(cmd,{id:20}).res,1);
 assert.equal(f.count(1000080),10);assert.equal(f.count(5002010),1);assert.equal(f.count(5002040),1);f.cold();assert.equal(f.count(1000080),10);
 const before=f.state();assert.equal(f.call(14104,{id:20}).res,0);assert.equal(f.call(14109).res,0);assert.deepEqual(f.state(),before);
});
test('legacy ordinary reward20 already included its bonus: banner skips it and never reissues tickets',t=>{
 const f=fixture(t,41);f.seed();getHangup(f.p).reward_ids=[20];f.p.markDirty('hangup');assert.ok(f.p.flush(true));
 assert.equal(f.call(14109).id,40);assert.equal(f.count(1000080),10);assert.equal(f.count(5003010),0);f.cold();assert.equal(getHangup(f.p).his_ext_id,40);
});
test('sparse legacy bonus40 remains paid while a previously missing banner20 can still be claimed',t=>{
 const f=fixture(t,41);f.seed();getHangup(f.p).reward_ids=[40];f.p.markDirty('hangup');assert.ok(f.p.flush(true));
 assert.equal(f.call(14109).id,40);assert.equal(f.count(1000080),10);const before=f.state();assert.equal(f.call(14109).res,0);assert.deepEqual(f.state(),before);
});
test('a new ordinary claim snapshots legacy paid bonuses before adding its own normal marker',t=>{
 const f=fixture(t,41);f.seed();getHangup(f.p).reward_ids=[20];f.p.markDirty('hangup');assert.ok(f.p.flush(true));
 assert.equal(f.call(14104,{id:40}).res,1);assert.equal(f.count(1000080),0);assert.equal(f.call(14109).id,40);assert.equal(f.count(1000080),10);
});
test('banner transaction failure after real SQL writes restores awards, migration and pending data before a successful retry',t=>{
 const f=fixture(t);f.seed();f.p.set('pending',{keep:11});const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
 f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('after partial SQL write');};assert.equal(f.call(14109).res,0);assert.equal(writes,2);assert.deepEqual(f.state(),before);assert.ok(f.packets.every(p=>![14101,17021,12011,20000].includes(p.cmd)));
 f.repo.saveModule=save;assert.equal(f.call(14109).res,1);assert.equal(f.count(1000080),10);f.cold();assert.equal(f.count(1000080),10);assert.equal(getHangup(f.p).his_ext_id,20);
});
for(const bad of ['', {0:{type:'gain',label:'item',base_id:999999999,num:1}}, {0:{type:'gain',label:'item',base_id:1000080,num:-1}}, {0:{type:'gain',label:'item',base_id:1000080,num:1.5}}])test('invalid banner configuration cannot consume a marker: '+JSON.stringify(bad),t=>{
 const f=fixture(t);f.seed();const records=f.data.records.bind(f.data);f.data.records=((name:string,key:string)=>name==='main_guard_data'&&key==='bossAwardData'?records<any>(name,key).map(r=>r.stage_id===20?{...r,reward_2:bad}:r):records(name,key))as any;
 const before=f.state();assert.equal(f.call(14109).res,0);assert.deepEqual(f.state(),before);
});
test('banner ticket overflow rejects the entire reward while exact uint32 maximum succeeds',t=>{
 const f=fixture(t);f.seed();f.p.set('bag',{next_id:1001,items:[{id:1000,base_id:1000080,num:0xffffffff-9,bind:1}]});assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call(14109).res,0);assert.deepEqual(f.state(),before);
 f.p.set('bag',{next_id:1001,items:[{id:1000,base_id:1000080,num:0xffffffff-10,bind:1}]});assert.equal(f.call(14109).res,1);assert.equal(f.count(1000080),0xffffffff);f.cold();assert.equal(f.count(1000080),0xffffffff);
});
test('banner-only rows85 and all other extra rows cannot be claimed through ordinary14104',t=>{
 const f=fixture(t,86);f.seed();const before=f.state();assert.equal(f.call(14104,{id:85}).res,0);assert.deepEqual(f.state(),before);
});
test('all eleven banners follow stage order including interleaved extra rows and remain complete after restart',t=>{
 const f=fixture(t,602);f.seed();const expected=[20,40,60,85,120,130,145,155,165,175,185];for(const id of expected){assert.equal(f.call(14109).id,id);assert.equal(f.packets.findLast(p=>p.cmd===14109)?.data.res,1);}f.cold();assert.equal(getHangup(f.p).his_ext_id,185);const before=f.state();assert.equal(f.call(14109).res,0);assert.deepEqual(f.state(),before);
});

test('legacy banner projection reads the already-paid prefix without persisting a migration',t=>{
 const f=fixture(t,41);f.seed();getHangup(f.p).reward_ids=[20];f.p.markDirty('hangup');assert.ok(f.p.flush(true));f.cold();
 const before=structuredClone(f.p.read('hangup')),sql=f.db.all('SELECT * FROM role_module ORDER BY module');assert.equal(f.call(14101).his_ext_id,20);assert.deepEqual(f.p.read('hangup'),before);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),sql);assert.equal((f.p.read<any>('hangup')).ext_legacy_ids,undefined);
});
test('all old ordinary bonuses stay paid without forcing a migration save on rejection',t=>{
 const f=fixture(t,602);f.seed();getHangup(f.p).reward_ids=[20,40,60,85,120,130,145,155,165,175,185];f.p.markDirty('hangup');assert.ok(f.p.flush(true));const before=f.state();const r=f.call(14109);assert.equal(r.res,0);assert.equal(r.id,185);assert.deepEqual(f.state(),before);
});
test('ordinary milestone rejection also leaves a pristine module and pending saves intact',t=>{
 const f=fixture(t);f.p.set('pending',{keep:3});const before=f.state();assert.equal(f.call(14104,{id:1}).res,0);assert.deepEqual(f.state(),before);
});
test('an invalid saved banner marker is rejected without resetting it or reissuing the first prize',t=>{
 const f=fixture(t,602);f.seed();getHangup(f.p).his_ext_id=-1;f.p.markDirty('hangup');assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call(14109).res,0);assert.deepEqual(f.state(),before);
});
