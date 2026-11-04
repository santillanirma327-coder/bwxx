import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ActivityDrawModule} from '../src/game/modules/activity/draw.ts';
import {ActivityCommonModule} from '../src/game/modules/activity/common.ts';
import {legacyDrawPeriod} from '../src/game/services/legacyDrawSchedule.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {consumeAdd} from '../src/game/modules/activity/common.ts';
import {assertConsumeState} from '../src/game/services/activityDrawStateValidation.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {Session} from '../src/game/session.ts';
const data=new GameData('data/config'),MAX=2147483647;
function fixture(t){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
 const world=new World({...WORLD_DEPS(data),repo});world.deps.config.openTime=0;
 const a=repo.findOrCreateAccount({account:'consume-progress',zoneId:1});
 let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'消费边界',lev:180,career:0,sex:1,realm:1,gold:0}));
 const term=legacyDrawPeriod(world,'point');assert.ok(term);
 const activity={pjsets:{term_start:term.start,term_id:term.id,remain:60,wish:0,had:{},free_at:world.now()+86400,gold_date:new Date((world.now()+28800)*1000).toISOString().slice(0,10),gold_used:0},consume:{total:1000,claimed:[1],metadata:{keep:7}},untouched:{keep:9}};
 p.set('activity',structuredClone(activity));p.set('bag',{items:[],next_id:1});p.set('wallet',{res:{'-3':10000}});assert.ok(p.flush(true));
 const packets=[],handlers=new Map(),session={player:p,world,send:(cmd,data)=>packets.push({cmd,data:structuredClone(data)})};
 for(const module of [new ActivityDrawModule(),new ActivityCommonModule()])module.register({on:(cmd,handler)=>handlers.set(cmd,handler)});
 return{db,repo,world,session,activity,get p(){return p;},cold(){p=new Player(repo,repo.getRole(p.rid));session.player=p;},
  sql:()=>db.all('SELECT * FROM role_module ORDER BY module'),
  durable(total,claimed=[1]){db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify({...activity,consume:{...activity.consume,total,claimed}}),p.rid,'activity');},
  call(cmd=30609,args={times:1}){packets.length=0;handlers.get(cmd)({cmd,world,session,data:args,reply:session.send});return packets.findLast(p=>p.cmd===cmd)?.data;},packets};
}
for(const source of ['warm','cold','pending'])for(const total of [MAX,MAX-499])test(`consume final int32 overflow ${source}/${total} refuses complete paid mutation`,t=>{
 const f=fixture(t);f.durable(total);if(source==='cold')f.cold();if(source==='pending'){f.durable(1000);f.p.set('activity',{...f.activity,consume:{...f.activity.consume,total}});}
 const before=f.sql(),pending=structuredClone(f.p.read('activity')),dirty=f.p.dirtyCount;
 assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.packets.map(p=>p.cmd),[30609]);
});
for(const kind of ['total','claimed','missing'])test(`stale warm consume ${kind} cannot erase higher durable progress`,t=>{
 const f=fixture(t);f.durable(kind==='total'?1001:1000,kind==='claimed'?[1,2]:[1]);
 if(kind==='missing'){const pending=structuredClone(f.activity);delete pending.consume;f.p.set('activity',pending);}
 const before=f.sql(),pending=structuredClone(f.p.peek('activity'));assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])test(`background ${mode} cannot erase durable consume`,t=>{
 const f=fixture(t);f.call(30607,{});
 f.durable(2000,[1,2]);f.p.set('activity',structuredClone(f.activity));const before=f.sql();
 if(mode==='flush')assert.equal(f.p.flush(true),false);
 if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
 if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
 if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{activity:f.activity}}]));
 if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',f.activity));
 assert.deepEqual(f.sql(),before);
});
test('healthy exact int32 boundary includes legitimate pending increment',t=>{
 const f=fixture(t);f.durable(MAX-600);f.cold();const pending=structuredClone(f.p.read('activity'));pending.consume.total+=100;f.p.set('activity',pending);
 assert.equal(f.call().res,1);const saved=f.repo.loadModule(f.p.rid,'activity');assert.equal(saved.consume.total,MAX);assert.deepEqual(saved.consume.claimed,[1]);assert.deepEqual(saved.consume.metadata,{keep:7});assert.deepEqual(saved.untouched,{keep:9});assert.equal(f.repo.loadModule(f.p.rid,'wallet').res['-3'],9500);
});
test('claim with stale cached history cannot pay a previously durable claimed tier twice',t=>{
 const f=fixture(t);f.durable(1000,[1,2]);const before=f.sql(),pending=structuredClone(f.p.peek('activity'));
 const reply=f.call(19331,{task_id:2});
 assert.equal(reply.res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.deepEqual(f.packets.map(p=>p.cmd),[19331]);
});
test('consume read with stale cached history cannot display an already claimed reward as claimable',t=>{
 const f=fixture(t);f.durable(1000,[1,2]);const before=f.sql(),reply=f.call(19329,{});
 assert.ok(reply.status===0||reply.acc_list.find(v=>v.task_id===2)?.status===2);assert.deepEqual(f.sql(),before);
});
for(const source of ['warm','cold','pending'])for(const consume of [null,[],{total:'1000',claimed:[]},{total:MAX+1,claimed:[]},{total:1000,claimed:'1'},{total:1000,claimed:[-1]}])for(const cmd of [19329,19331,30609])test(`bad consume ${JSON.stringify(consume)} ${source}/${cmd} preserves evidence`,t=>{
 const f=fixture(t),bad={...f.activity,consume};
 if(source==='pending')f.p.set('activity',bad);else{f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'activity');if(source==='cold')f.cold();}
 const before=f.sql(),pending=structuredClone(f.p.read('activity')),dirty=f.p.dirtyCount,reply=f.call(cmd,cmd===19331?{task_id:2}:cmd===30609?{times:1}:{});
 assert.equal(cmd===19329?reply.status:reply.res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
});
for(const gold of [-1,0.5,NaN,Infinity,'500',true,MAX+1])test(`invalid consume increment ${String(gold)} creates no defaults or writes`,t=>{
 const f=fixture(t),before=f.sql(),pending=structuredClone(f.p.peek('activity')),dirty=f.p.dirtyCount;
 assert.throws(()=>consumeAdd(f.p,gold));assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.equal(f.p.dirtyCount,dirty);
});
test('zero consume increment leaves a missing legacy child absent',t=>{
 const f=fixture(t),root={pjsets:f.activity.pjsets};f.p.set('activity',root);assert.ok(f.p.flush(true));const before=f.sql(),dirty=f.p.dirtyCount;
 assert.equal(consumeAdd(f.p,0),0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),root);assert.equal(f.p.dirtyCount,dirty);
});
for(const first of [30607,30611,19305,'consume'])for(const child of ['consume','pjsets','charger','jade'])test(`composed activity save guard ${first} still protects ${child}`,t=>{
 const f=fixture(t);if(first==='consume')assertConsumeState(f.p);else f.call(first,{});
 const good=f.repo.loadModule(f.p.rid,'activity'),bad={...good,[child]:child==='consume'?{total:'1',claimed:[]}:child==='pjsets'?{remain:'1'}:{total:'1'}};
 f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'activity');f.p.set('activity',good);const before=f.sql();assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);
 f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(good),f.p.rid,'activity');assert.ok(f.p.flush(true));
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`consume source refuses login/takeover before binding ${source}/${cmd}`,async t=>{
 const f=fixture(t),world=f.world,session=new Session({id:'consume-new',close(){}},{sendFrame(){}},world);
 session.account=f.repo.getAccountById(f.p.row.account_id);session.state=1;world.addSession(session);
 const previous=new Session({id:'consume-old',close(){}},{sendFrame(){}},world);
 if(source!=='cold'){previous.player=f.p;previous.account=session.account;world.addSession(previous);world.addOnline(previous);}
 const bad={...f.activity,consume:{total:'1000',claimed:[1]}};
 if(source==='pending')f.p.set('activity',bad);else f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'activity');
 const before=f.sql(),packets=[],handlers=new Map();new LoginModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const ctx={session,world,cmd,data:{rid:f.p.rid},reply:(_cmd,payload)=>packets.push(payload)};
 await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/累计消费存档异常/);assert.equal(session.player,null);assert.deepEqual(f.sql(),before);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:previous);
 if(source==='pending')f.p.set('activity',structuredClone(f.activity));else f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(f.activity),f.p.rid,'activity');
 await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
for(const cmd of [30609,19331])test(`consume partial shared write rolls back spend/award/history and pending ${cmd}`,t=>{
 const f=fixture(t),before=f.sql(),pending=structuredClone(f.p.peek('activity')),save=f.repo.saveModule.bind(f.repo);let reached=false;
 f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='activity'){reached=true;throw Error('consume-partial-write');}};
 assert.equal(f.call(cmd,cmd===30609?{times:1}:{task_id:2}).res,0);assert.ok(reached);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
 f.repo.saveModule=save;assert.equal(f.call(cmd,cmd===30609?{times:1}:{task_id:2}).res,1);const saved=f.repo.loadModule(f.p.rid,'activity');assert.equal(saved.consume.total,cmd===30609?1500:1000);assert.deepEqual(saved.consume.claimed,cmd===30609?[1]:[1,2]);
});
test('retired duplicate claimed IDs and metadata survive a legitimate draw and new claim',t=>{
 const f=fixture(t);f.durable(1000,[1,999999,1]);f.cold();assert.equal(f.call().res,1);assert.equal(f.call(19331,{task_id:2}).res,1);
 const saved=f.repo.loadModule(f.p.rid,'activity');assert.deepEqual(saved.consume,{total:1500,claimed:[1,999999,1,2],metadata:{keep:7}});assert.deepEqual(saved.untouched,{keep:9});const before=f.sql();assert.equal(f.call(19331,{task_id:2}).res,0);assert.deepEqual(f.sql(),before);
});
