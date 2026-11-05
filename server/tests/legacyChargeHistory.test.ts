import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {World} from '../src/game/world.ts';
import {ActivityCommonModule} from '../src/game/modules/activity/common.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {assertChargeState} from '../src/game/services/activityDrawStateValidation.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {Session} from '../src/game/session.ts';
import {ActivityDrawModule} from '../src/game/modules/activity/draw.ts';
import {assertConsumeState,assertUpLevelState} from '../src/game/services/activityDrawStateValidation.ts';
const data=new GameData('data/config'),today=new Date(Date.now()+28800000).toISOString().slice(0,10);
function fixture(t){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'legacy-charge-evidence',zoneId:1});let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'旧记录保护',lev:180,career:0,sex:1,realm:1,gold:0}));
 const activity={up_level:[],consume:{total:0,claimed:[]},login:{days:3,last:today,his:[]},metadata:{keep:7}};p.set('activity',structuredClone(activity));p.set('bag',{items:[],next_id:1});p.set('wallet',{res:{'-3':10000}});p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'1':1}});assert.ok(p.flush(true));
 const world=new World({...WORLD_DEPS(data),repo});world.deps.config.openTime=0;const packets=[],session={player:p,world,send:(cmd,data)=>packets.push({cmd,data:structuredClone(data)})},handlers=new Map();for(const m of [new ActivityCommonModule(),new RechargeModule(),new ActivityDrawModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 return{db,repo,world,session,activity,get p(){return p;},packets,cold(){p=new Player(repo,repo.getRole(p.rid));session.player=p;},sql:()=>db.all('SELECT * FROM role_module ORDER BY module'),write(login){db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify({...activity,login}),p.rid,'activity');},call(cmd=12302){packets.length=0;handlers.get(cmd)({cmd,world,session,data:cmd===12302?{type:0,reward_id:2}:cmd===19103?{id:100001}:{},reply:session.send});return packets.findLast(p=>p.cmd===cmd)?.data;}};
}
for(const source of ['warm','pending'])for(const cmd of [19101,12302])test(`legacy durable claimed history ${source}/${cmd} cannot be migrated from stale cache`,t=>{
 const f=fixture(t);f.write({...f.activity.login,his:[100001]});if(source==='pending')f.p.set('activity',{...f.activity,login:{...f.activity.login,his:[999999]}});const before=f.sql(),pending=structuredClone(f.p.read('activity')),reply=f.call(cmd);
 assert.equal(cmd===19101?reply.days:reply.res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])test(`legacy migration history background ${mode} cannot erase claimed evidence`,t=>{
 const f=fixture(t);assertChargeState(f.p);f.write({...f.activity.login,his:[100001]});f.p.markDirty('activity');const before=f.sql();
 if(mode==='flush')assert.equal(f.p.flush(true),false);
 if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
 if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
 if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{activity:f.activity}}]));
 if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',f.activity));assert.deepEqual(f.sql(),before);
});
for (const mode of ['flush', 'saveAll']) test(`fresh player background ${mode} cannot overwrite durable legacy login history before activity access`, t => {
 const f = fixture(t);
 f.cold();
 f.p.read('activity');
 f.write({...f.activity.login, his:[100001]});
 if (mode === 'flush') f.p.markDirty('activity');
 const before = f.sql();
 const result = mode === 'flush' ? f.p.flush(true) : f.p.saveAll();
 assert.equal(result, false);
 assert.deepEqual(f.sql(), before);
 assert.deepEqual(f.p.read('activity'), f.activity);
});
for(const source of ['warm','cold','pending'])for(const field of ['days','last','his'])for(const cmd of [19101,12302])test(`bad old login ${source}/${field}/${cmd} refuses before default or migration`,t=>{
 const f=fixture(t),bad={...f.activity.login,[field]:field==='days'?'3':field==='last'?'2026-02-31':[-1]};if(source==='pending')f.p.set('activity',{...f.activity,login:bad});else{f.write(bad);if(source==='cold')f.cold();}const before=f.sql(),reply=f.call(cmd);assert.equal(cmd===19101?reply.days:reply.res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
});
test('healthy legacy migration inherits actual retired duplicate claimed history and never old login days as payment',t=>{
 const f=fixture(t);f.write({...f.activity.login,his:[100001,999999,100001]});f.cold();const before=f.sql();assert.equal(f.call(19101).days,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.read('activity').charge,undefined);assert.equal(f.call().res,1);
 assert.deepEqual(f.repo.loadModule(f.p.rid,'activity').charge,{cycle:1,days:1,last:today,his:[100001,999999,100001]});const stable=f.sql();assert.equal(f.call(19103).res,0);assert.deepEqual(f.sql(),stable);
});
for(const first of ['charge','consume','up',30607,30611,19305])for(const kind of ['bad','history'])test(`last ${first} shared guard retains legacy login ${kind} protection`,t=>{
 const f=fixture(t);if(first==='charge')assertChargeState(f.p);else if(first==='consume')assertConsumeState(f.p);else if(first==='up')assertUpLevelState(f.p);else f.call(first);
 f.write({...f.activity.login,[kind==='bad'?'days':'his']:kind==='bad'?'3':[100001]});f.p.markDirty('activity');const before=f.sql();assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);f.write(f.activity.login);assert.ok(f.p.flush(true));
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])for(const kind of ['days','last','delete'])test(`legacy ${kind} evidence cannot regress through ${mode}`,t=>{
 const f=fixture(t);assertChargeState(f.p);f.write({...f.activity.login,days:4,last:'2099-12-31',his:[100001]});const pending=structuredClone(f.activity);pending.login.his=[100001];if(kind==='days')pending.login.last='2099-12-31';if(kind==='last')pending.login.days=4;if(kind==='delete')delete pending.login;f.p.set('activity',pending);const before=f.sql();
 if(mode==='flush')assert.equal(f.p.flush(true),false);
 if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
 if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
 if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{},includePending:true}]));
 if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',pending));assert.deepEqual(f.sql(),before);
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`legacy login source refuses binding before takeover ${source}/${cmd}`,async t=>{
 const f=fixture(t),world=f.world,session=new Session({id:'legacy-new',close(){}},{sendFrame(){}},world);session.account=f.repo.getAccountById(f.p.row.account_id);session.state=1;world.addSession(session);
 const previous=new Session({id:'legacy-old',close(){}},{sendFrame(){}},world);if(source!=='cold'){previous.player=f.p;previous.account=session.account;world.addSession(previous);world.addOnline(previous);}
 const bad={...f.activity.login,his:'100001'};if(source==='pending')f.p.set('activity',{...f.activity,login:bad});else f.write(bad);const before=f.sql(),packets=[],handlers=new Map();new LoginModule().register({on:(cmd,h)=>handlers.set(cmd,h)});const ctx={session,world,cmd,data:{rid:f.p.rid},reply:(_cmd,payload)=>packets.push(payload)};
 await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/累计充值天数存档异常/);assert.equal(session.player,null);assert.deepEqual(f.sql(),before);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:previous);
 if(source==='pending')f.p.set('activity',structuredClone(f.activity));else f.write(f.activity.login);await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
test('partial first qualification rollback keeps exact legacy history and new-cycle absence then retries without duplicate reward',t=>{
 const f=fixture(t);f.write({...f.activity.login,his:[100001,999999,100001]});f.cold();f.p.set('unrelated',{pending:7});const before=f.sql(),pending=structuredClone(f.p.read('activity')),row={...f.p.row},save=f.repo.saveModule.bind(f.repo);let reached=false;
 f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='activity'){reached=true;throw Error('legacy-migration-partial');}};
 assert.equal(f.call().res,0);assert.ok(reached);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.deepEqual({...f.p.row},row);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);f.repo.saveModule=save;assert.equal(f.call().res,1);assert.deepEqual(f.repo.loadModule(f.p.rid,'activity').charge.his,[100001,999999,100001]);const stable=f.sql();assert.equal(f.call(19103).res,0);assert.deepEqual(f.sql(),stable);
});
test('legacy history remains protected after charge exists without re-importing it into a later cycle',t=>{
 const f=fixture(t),root={...f.activity,login:{...f.activity.login,his:[100001,999999]},charge:{cycle:2,days:1,last:today,his:[]}};f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(root),f.p.rid,'activity');f.cold();assert.equal(f.call().res,1);const actual=f.repo.loadModule(f.p.rid,'activity');assert.deepEqual(actual.charge.his,[]);assert.deepEqual(actual.login.his,[100001,999999]);
 f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify({...actual,login:{...actual.login,his:[100001,999999,100002]}}),f.p.rid,'activity');const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);
});
for(const root of [{},{login:{days:0,last:'',his:[]}},{login:{days:3,last:today,his:[999999,999999]}}])test(`safe legacy query is read-only ${JSON.stringify(root)}`,t=>{
 const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(root),f.p.rid,'activity');f.cold();const before=f.sql(),dirty=f.p.dirtyCount;assert.equal(f.call(19101).days,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,dirty);assert.equal(f.p.read('activity').charge,undefined);assert.deepEqual(f.p.read('activity'),root);
});
