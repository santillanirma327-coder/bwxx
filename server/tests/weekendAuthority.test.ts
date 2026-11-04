import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ActivityCommonModule} from '../src/game/modules/activity/common.ts';
import {assertChargeState,assertWeekendState,assertConsumeState,assertUpLevelState} from '../src/game/services/activityDrawStateValidation.ts';
import {ActivityDrawModule} from '../src/game/modules/activity/draw.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {Session} from '../src/game/session.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {countItem} from '../src/game/services/item.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config'),today=new Date(Date.now()+28800000).toISOString().slice(0,10);
function fixture(t){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'weekend-evidence',zoneId:1});let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'周末记录',lev:180,career:0,sex:1,realm:1,gold:0}));
 const activity={up_level:[],consume:{total:0,claimed:[]},weekend:{date:today,ids:[]},metadata:{keep:7}};p.set('activity',structuredClone(activity));p.set('bag',{items:[],next_id:1});p.set('wallet',{res:{'-3':10000}});p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'1':1}});assert.ok(p.flush(true));
 const world=new World({...WORLD_DEPS(data),repo}),packets=[],session={player:p,world,send:(cmd,data)=>packets.push({cmd,data:structuredClone(data)})},handlers=new Map();for(const m of [new ActivityCommonModule(),new ActivityDrawModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 return{db,repo,world,session,activity,get p(){return p;},packets,cold(){p=new Player(repo,repo.getRole(p.rid));session.player=p;},sql:()=>db.all('SELECT * FROM role_module ORDER BY module'),write(weekend){db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify({...activity,weekend}),p.rid,'activity');},call(cmd=19012){packets.length=0;handlers.get(cmd)({cmd,world,session,data:cmd===19012?{lev:15}:cmd===31502?{id:1}:{},reply:session.send});return packets.findLast(p=>p.cmd===cmd)?.data;}};
}
for(const source of ['warm','pending'])for(const kind of ['claimed','future'])test(`up-level claim cannot erase durable weekend ${source}/${kind}`,t=>{
 const f=fixture(t);f.write(kind==='claimed'?{date:today,ids:[1]}:{date:'2099-12-31',ids:[1,2,3]});if(source==='pending')f.p.set('activity',{...f.activity,weekend:{date:today,ids:[2]}});const before=f.sql(),pending=structuredClone(f.p.read('activity'));
 assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.deepEqual(f.packets.map(p=>p.cmd),[19012]);
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])for(const kind of ['claimed','future'])test(`background ${mode} cannot erase weekend ${kind}`,t=>{
 const f=fixture(t);assertChargeState(f.p);f.write(kind==='claimed'?{date:today,ids:[1]}:{date:'2099-12-31',ids:[1,2,3]});f.p.markDirty('activity');const before=f.sql();
 if(mode==='flush')assert.equal(f.p.flush(true),false);
 if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
 if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
 if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{activity:f.activity}}]));
 if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',f.activity));assert.deepEqual(f.sql(),before);
});
for(const source of ['warm','cold','pending'])for(const bad of [{date:'2026-02-31',ids:[]},{date:today,ids:'1'},{date:today,ids:[4]}])for(const cmd of [31501,31502,19012])test(`bad weekend ${source}/${JSON.stringify(bad)}/${cmd} preserves evidence`,t=>{
 const f=fixture(t);if(source==='pending')f.p.set('activity',{...f.activity,weekend:bad});else{f.write(bad);if(source==='cold')f.cold();}const before=f.sql(),reply=f.call(cmd);assert.equal(cmd===31501?reply.status:reply.res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
});
test('safe next-day reset permits current original weekend reward and saves its new marker',t=>{
 const f=fixture(t);f.world.now=()=>Date.parse('2026-10-24T10:00:00+08:00')/1000;f.write({date:'2026-10-23',ids:[1,2,3]});f.cold();assert.equal(f.call(31502).res,1);assert.deepEqual(f.repo.loadModule(f.p.rid,'activity').weekend,{date:'2026-10-24',ids:[1]});const before=f.sql();assert.equal(f.call(31502).res,0);assert.deepEqual(f.sql(),before);
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`weekend source refuses binding and takeover ${source}/${cmd}`,async t=>{
 const f=fixture(t),world=f.world,session=new Session({id:'weekend-new',close(){}},{sendFrame(){}},world);session.account=f.repo.getAccountById(f.p.row.account_id);session.state=1;world.addSession(session);
 const previous=new Session({id:'weekend-old',close(){}},{sendFrame(){}},world);if(source!=='cold'){previous.player=f.p;previous.account=session.account;world.addSession(previous);world.addOnline(previous);}
 if(source==='pending')f.p.set('activity',{...f.activity,weekend:{date:today,ids:'1'}});else f.write({date:today,ids:'1'});
 const before=f.sql(),packets=[],handlers=new Map();new LoginModule().register({on:(cmd,h)=>handlers.set(cmd,h)});const ctx={session,world,cmd,data:{rid:f.p.rid},reply:(_cmd,payload)=>packets.push(payload)};
 await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/周末礼包存档异常/);assert.equal(session.player,null);assert.deepEqual(f.sql(),before);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:previous);
 if(source==='pending')f.p.set('activity',structuredClone(f.activity));else f.write(f.activity.weekend);await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
for(const first of ['weekend','charge','consume','up',30607,30611,19305])for(const kind of ['claimed','future','bad'])test(`last guard ${first} keeps weekend ${kind}`,t=>{
 const f=fixture(t);if(first==='weekend')assertWeekendState(f.p);else if(first==='charge')assertChargeState(f.p);else if(first==='consume')assertConsumeState(f.p);else if(first==='up')assertUpLevelState(f.p);else f.call(first);
 f.write(kind==='claimed'?{date:today,ids:[1]}:kind==='future'?{date:'2099-12-31',ids:[1,2,3]}:{date:today,ids:[0]});f.p.markDirty('activity');const before=f.sql();assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);f.write(f.activity.weekend);assert.ok(f.p.flush(true));
});
for(const child of ['up_level','consume','charge','login','pjsets','charger','jade'])test(`weekend last guard retains shared ${child} protection`,t=>{
 const f=fixture(t);assertWeekendState(f.p);const bad={...f.activity,[child]:child==='up_level'?'15':child==='consume'?{total:'0',claimed:[]}:child==='charge'?{cycle:0,days:0,last:'',his:[]}:child==='login'?{days:'1',last:'',his:[]}:child==='pjsets'?{remain:'60'}:{total:'1'}};
 f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'activity');f.p.markDirty('activity');const before=f.sql();assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);
});
for(const source of ['sql','pending'])for(const cmd of [31501,31502,19012])test(`missing or unreadable durable root ${source}/${cmd} stays intact`,t=>{
 const f=fixture(t);if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{bad',f.p.rid,'activity');else f.p.set('activity',null);const before=f.sql();const reply=f.call(cmd);assert.equal(cmd===31501?reply.status:reply.res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
});
for(const value of [{},{weekend:{date:'',ids:[]}},{weekend:{date:'2099-12-31',ids:[1,1,3],metadata:{keep:7}}}])test(`safe legacy weekend query never writes ${JSON.stringify(value)}`,t=>{
 const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(value),f.p.rid,'activity');f.cold();const before=f.sql(),dirty=f.p.dirtyCount;assert.equal(f.call(31501).status,1);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.p.read('activity'),value);
});
test('partial shared reward save preserves weekend SQL and pending then retries once',t=>{
 const f=fixture(t);f.write({date:today,ids:[1,1,3],metadata:{keep:7}});f.cold();f.p.set('unrelated',{pending:7});const before=f.sql(),pending=structuredClone(f.p.read('activity')),dirty=f.p.dirtyCount,save=f.repo.saveModule.bind(f.repo);let reached=false;
 f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='activity'){reached=true;throw Error('weekend-partial');}};
 assert.equal(f.call().res,0);assert.ok(reached);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.packets.map(p=>p.cmd),[19012]);f.repo.saveModule=save;
 assert.equal(f.call().res,1);assert.deepEqual(f.repo.loadModule(f.p.rid,'activity').weekend,pending.weekend);const after=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),after);f.cold();assert.deepEqual(f.p.read('activity').weekend,pending.weekend);
});
test('original Saturday Sunday Monday and next Saturday grant exact rewards across midnight and cold reload',t=>{
 const f=fixture(t);f.write({date:'2026-10-23',ids:[1,2,3]});f.cold();const gold=getRes(f.p,RES_ATTR.gold),pills=countItem(f.p,1000050);
 for(const [date,id] of [['2026-10-24',1],['2026-10-25',2],['2026-10-26',3],['2026-10-31',1]]){
  f.world.now=()=>Date.parse(date+'T00:00:00+08:00')/1000;const packets=[];new ActivityCommonModule().register({on:(cmd,h)=>{if(cmd===31502)packets.push(h);}});const claim=()=>{f.packets.length=0;packets[0]({cmd:31502,world:f.world,session:f.session,data:{id},reply:f.session.send});return f.packets.findLast(p=>p.cmd===31502).data;};
  assert.equal(claim().res,1);assert.deepEqual(f.repo.loadModule(f.p.rid,'activity').weekend,{date,ids:[id]});const before=f.sql();assert.equal(claim().res,0);assert.deepEqual(f.sql(),before);f.cold();assert.equal(claim().res,0);assert.deepEqual(f.sql(),before);
 }
 assert.equal(getRes(f.p,RES_ATTR.gold)-gold,600);assert.equal(countItem(f.p,1000050)-pills,200);
});
