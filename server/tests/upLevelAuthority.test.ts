import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ActivityCommonModule} from '../src/game/modules/activity/common.ts';
import {assertConsumeState} from '../src/game/services/activityDrawStateValidation.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {World} from '../src/game/world.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {Session} from '../src/game/session.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {ActivityDrawModule} from '../src/game/modules/activity/draw.ts';
import {assertUpLevelState} from '../src/game/services/activityDrawStateValidation.ts';
const data=new GameData('data/config');
function fixture(t){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
 const a=repo.findOrCreateAccount({account:'up-level-evidence',zoneId:1});let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'升级奖励',lev:180,career:0,sex:1,realm:1,gold:0}));
 const activity={up_level:[],consume:{total:0,claimed:[]},metadata:{keep:7}};p.set('activity',activity);p.set('bag',{items:[],next_id:1});p.set('wallet',{res:{'-3':10000}});assert.ok(p.flush(true));
 p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'1':1}});assert.ok(p.flush(true));
 const world=new World({...WORLD_DEPS(data),repo});world.deps.config.openTime=0;const packets=[],session={player:p,world,send:(cmd,data)=>packets.push({cmd,data:structuredClone(data)})},handlers=new Map();for(const module of [new ActivityCommonModule(),new ActivityDrawModule()])module.register({on:(cmd,h)=>handlers.set(cmd,h)});
 return{db,repo,world,session,activity,get p(){return p;},packets,cold(){p=new Player(repo,repo.getRole(p.rid));session.player=p;},sql:()=>db.all('SELECT * FROM role_module ORDER BY module'),write(value){db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(value),p.rid,'activity');},call(cmd=19012){packets.length=0;handlers.get(cmd)({cmd,world,session,data:{lev:15},reply:session.send});return packets.findLast(p=>p.cmd===cmd)?.data;}};
}
for(const source of ['warm','cold','pending'])for(const cmd of [19011,19012])test(`already durable claimed tier ${source}/${cmd} cannot display/reward again`,t=>{
 const f=fixture(t);f.write({...f.activity,up_level:[15,20]});if(source==='cold')f.cold();if(source==='pending')f.p.set('activity',{...f.activity,up_level:[20]});
 const before=f.sql(),reply=f.call(cmd);if(cmd===19012){assert.equal(reply.res,0);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);}else assert.ok(reply.open===0||reply.list.find(r=>r.lev===15)?.status===1);assert.deepEqual(f.sql(),before);
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])test(`higher persistent up-level claim history blocks background ${mode}`,t=>{
 const f=fixture(t);assertConsumeState(f.p);f.write({...f.activity,up_level:[15,20]});f.p.markDirty('activity');const before=f.sql();
 if(mode==='flush')assert.equal(f.p.flush(true),false);
 if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
 if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
 if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{activity:f.activity}}]));
 if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',f.activity));
 assert.deepEqual(f.sql(),before);
});
for(const source of ['warm','cold','pending'])for(const value of ['15',null,[-1],[15,'20']])test(`malformed up-level ${source}/${JSON.stringify(value)} still refuses claim`,t=>{
 const f=fixture(t),bad={...f.activity,up_level:value};if(source==='pending')f.p.set('activity',bad);else{f.write(bad);if(source==='cold')f.cold();}const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[19012]);
});
test('legitimate pending unknown/duplicate history and new reward survive',t=>{
 const f=fixture(t);f.write({...f.activity,up_level:[20,999999,20]});f.cold();const pending=f.p.read('activity');pending.up_level.push(25);f.p.markDirty('activity');assert.equal(f.call().res,1);assert.deepEqual(f.repo.loadModule(f.p.rid,'activity').up_level,[20,999999,20,25,15]);
});
for(const first of ['up','consume',30607,30611,19305])for(const child of ['up_level','consume','pjsets','charger','jade'])test(`shared background guard ${first} still validates ${child}`,t=>{
 const f=fixture(t);if(first==='up')assertUpLevelState(f.p);else if(first==='consume')assertConsumeState(f.p);else f.call(first);
 const good=f.repo.loadModule(f.p.rid,'activity'),bad={...good,[child]:child==='up_level'?'15':child==='consume'?{total:'0',claimed:[]}:child==='pjsets'?{remain:'60'}:{total:'1'}};
 f.write(bad);f.p.set('activity',good);const before=f.sql();assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);f.write(good);assert.ok(f.p.flush(true));
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])for(const source of ['sql','pending'])test(`bad upgrade history ${source} cannot be serialized by ${mode}`,t=>{
 const f=fixture(t);assertUpLevelState(f.p);const bad={...f.activity,up_level:[15,NaN]};if(source==='sql'){f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{"up_level":[15,null]}',f.p.rid,'activity');f.p.markDirty('activity');}else f.p.set('activity',bad);const before=f.sql();
 if(mode==='flush')assert.equal(f.p.flush(true),false);
 if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
 if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
 if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{},includePending:true}]));
 if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',f.p.peek('activity')));
 assert.deepEqual(f.sql(),before);if(source==='pending')assert.ok(Number.isNaN(f.p.peek('activity').up_level[1]));
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`up-level source refuses binding and takeover ${source}/${cmd}`,async t=>{
 const f=fixture(t),world=f.world,session=new Session({id:'up-new',close(){}},{sendFrame(){}},world);session.account=f.repo.getAccountById(f.p.row.account_id);session.state=1;world.addSession(session);
 const previous=new Session({id:'up-old',close(){}},{sendFrame(){}},world);if(source!=='cold'){previous.player=f.p;previous.account=session.account;world.addSession(previous);world.addOnline(previous);}
 if(source==='pending')f.p.set('activity',{...f.activity,up_level:'15'});else f.write({...f.activity,up_level:'15'});
 const before=f.sql(),packets=[],handlers=new Map();new LoginModule().register({on:(cmd,h)=>handlers.set(cmd,h)});const ctx={session,world,cmd,data:{rid:f.p.rid},reply:(_cmd,payload)=>packets.push(payload)};
 await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/冲级有礼存档异常/);assert.equal(session.player,null);assert.deepEqual(f.sql(),before);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:previous);
 if(source==='pending')f.p.set('activity',structuredClone(f.activity));else f.write(f.activity);await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
test('partial upgrade reward save rolls back exact resources/history/pending then retries once',t=>{
 const f=fixture(t);f.p.set('unrelated',{pending:7});const before=f.sql(),pending=structuredClone(f.p.peek('activity')),dirty=f.p.dirtyCount,save=f.repo.saveModule.bind(f.repo);let reached=false;
 f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='activity'){reached=true;throw Error('up-partial');}};
 assert.equal(f.call().res,0);assert.ok(reached);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.packets.map(p=>p.cmd),[19012]);f.repo.saveModule=save;
 assert.equal(f.call().res,1);const saved=f.repo.loadModule(f.p.rid,'activity');assert.deepEqual(saved.up_level,[15]);const after=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),after);f.cold();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),after);
});
for(const value of [{},{up_level:[]},{up_level:[999999,15,15]}])test(`safe legacy history reads without defaults or writes ${JSON.stringify(value)}`,t=>{
 const f=fixture(t);f.write(value);f.cold();const before=f.sql(),dirty=f.p.dirtyCount;assert.equal(f.call(19011).open,1);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.p.read('activity'),value);
});
