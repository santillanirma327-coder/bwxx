import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ActivityCommonModule,recordActivityCharge} from '../src/game/modules/activity/common.ts';
import {assertConsumeState} from '../src/game/services/activityDrawStateValidation.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {World} from '../src/game/world.ts';
import {Session} from '../src/game/session.ts';
import {LoginModule} from '../src/game/modules/login.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {ActivityDrawModule} from '../src/game/modules/activity/draw.ts';
import {assertChargeState,assertUpLevelState} from '../src/game/services/activityDrawStateValidation.ts';
const data=new GameData('data/config'),now=Math.floor(Date.now()/1000),today=new Date((now+28800)*1000).toISOString().slice(0,10);
function fixture(t){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'charge-evidence',zoneId:1});let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'充值来源',lev:180,career:0,sex:1,realm:1,gold:0}));
 const activity={up_level:[],consume:{total:0,claimed:[]},charge:{cycle:1,days:1,last:today,his:[]},metadata:{keep:7}};p.set('activity',structuredClone(activity));p.set('bag',{items:[],next_id:1});p.set('wallet',{res:{'-3':10000}});assert.ok(p.flush(true));
 p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'1':1}});assert.ok(p.flush(true));
 const world=new World({...WORLD_DEPS(data),repo});world.deps.config.openTime=0;world.now=()=>now;const packets=[],session={player:p,world,send:(cmd,data)=>packets.push({cmd,data:structuredClone(data)})},handlers=new Map();for(const module of [new ActivityCommonModule(),new RechargeModule(),new ActivityDrawModule()])module.register({on:(cmd,h)=>handlers.set(cmd,h)});
 return{db,repo,world,session,activity,get p(){return p;},packets,cold(){p=new Player(repo,repo.getRole(p.rid));session.player=p;},sql:()=>db.all('SELECT * FROM role_module ORDER BY module'),write(charge){db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify({...activity,charge}),p.rid,'activity');},call(cmd=19103,args={id:100001}){packets.length=0;handlers.get(cmd)({cmd,world,session,data:args,reply:session.send});return packets.findLast(p=>p.cmd===cmd)?.data;}};
}
for(const source of ['warm','cold','pending'])for(const kind of ['claimed','cycle'])for(const cmd of [19101,19103])test(`durable charge ${kind} ${source}/${cmd} cannot regress or grant twice`,t=>{
 const f=fixture(t);f.write(kind==='claimed'?{cycle:1,days:1,last:today,his:[100001]}:{cycle:2,days:0,last:today,his:[]});if(source==='cold')f.cold();if(source==='pending')f.p.set('activity',structuredClone(f.activity));
 const before=f.sql(),reply=f.call(cmd);if(cmd===19103){assert.equal(reply.res,0);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);}else assert.ok(reply.days===0||(kind==='claimed'?reply.reward_his.some(r=>r.id===100001):reply.cycle>=2));assert.deepEqual(f.sql(),before);
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])for(const kind of ['claimed','cycle'])test(`charge ${kind} background ${mode} cannot erase durable evidence`,t=>{
 const f=fixture(t);assertConsumeState(f.p);f.write(kind==='claimed'?{cycle:1,days:1,last:today,his:[100001]}:{cycle:2,days:0,last:today,his:[]});f.p.markDirty('activity');const before=f.sql();
 if(mode==='flush')assert.equal(f.p.flush(true),false);
 if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
 if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
 if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{activity:f.activity}}]));
 if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'activity',f.activity));assert.deepEqual(f.sql(),before);
});
for(const source of ['warm','cold','pending'])for(const field of ['days','cycle','his','last'])for(const cmd of [19101,19103])test(`bad charge ${field} ${source}/${cmd} remains refused`,t=>{
 const f=fixture(t),charge={...f.activity.charge,[field]:field==='days'?'1':field==='cycle'?0:field==='his'?[-1]:'2026-02-31'};
 if(source==='pending')f.p.set('activity',{...f.activity,charge});else{f.write(charge);if(source==='cold')f.cold();}const before=f.sql(),reply=f.call(cmd);assert.equal(cmd===19103?reply.res:reply.days,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
});
test('legitimate pending qualifying day and retired duplicate history still claim the current tier',t=>{
 const f=fixture(t);f.write({cycle:1,days:0,last:'',his:[999999,999999]});f.cold();const root=f.p.read('activity');root.charge.days=1;root.charge.last=today;f.p.markDirty('activity');assert.equal(f.call().res,1);assert.deepEqual(f.repo.loadModule(f.p.rid,'activity').charge.his,[999999,999999,100001]);
});
test('all original cycle tiers claimed on previous natural day permit next cycle and reset its local history',t=>{
 const f=fixture(t),his=data.records('acc_day_charge_data','1').filter(r=>r.cycle_start<=1&&r.cycle_end>=1).map(r=>Number(r.id)),yesterday=new Date((now+28800-86400)*1000).toISOString().slice(0,10);assert.ok(his.length>0);f.write({cycle:1,days:7,last:yesterday,his});f.cold();
 assert.equal(f.p.commitMutation(()=>recordActivityCharge({world:f.world,session:f.session,cmd:0,data:{}},6)),true);assert.deepEqual(f.repo.loadModule(f.p.rid,'activity').charge,{cycle:2,days:1,last:today,his:[]});
});
for(const first of ['charge','consume','up',30607,30611,19305])for(const child of ['charge','up_level','consume','pjsets','charger','jade'])test(`composed last registration ${first} protects ${child}`,t=>{
 const f=fixture(t);if(first==='charge')assertChargeState(f.p);else if(first==='consume')assertConsumeState(f.p);else if(first==='up')assertUpLevelState(f.p);else f.call(first,{});
 const good=f.repo.loadModule(f.p.rid,'activity'),bad={...good,[child]:child==='charge'?{...f.activity.charge,days:'1'}:child==='up_level'?'15':child==='consume'?{total:'0',claimed:[]}:child==='pjsets'?{remain:'60'}:{total:'1'}};
 f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,'activity');f.p.set('activity',good);const before=f.sql();assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(good),f.p.rid,'activity');assert.ok(f.p.flush(true));
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`charge source refuses login/takeover ${source}/${cmd}`,async t=>{
 const f=fixture(t),world=f.world,session=new Session({id:'charge-new',close(){}},{sendFrame(){}},world);session.account=f.repo.getAccountById(f.p.row.account_id);session.state=1;world.addSession(session);
 const previous=new Session({id:'charge-old',close(){}},{sendFrame(){}},world);if(source!=='cold'){previous.player=f.p;previous.account=session.account;world.addSession(previous);world.addOnline(previous);}
 const bad={...f.activity.charge,days:'1'};if(source==='pending')f.p.set('activity',{...f.activity,charge:bad});else f.write(bad);
 const before=f.sql(),packets=[],handlers=new Map();new LoginModule().register({on:(cmd,h)=>handlers.set(cmd,h)});const ctx={session,world,cmd,data:{rid:f.p.rid},reply:(_cmd,payload)=>packets.push(payload)};
 await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/累计充值天数存档异常/);assert.equal(session.player,null);assert.deepEqual(f.sql(),before);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:previous);
 if(source==='pending')f.p.set('activity',structuredClone(f.activity));else f.write(f.activity.charge);await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
for(const field of ['cycle','days','last','his'])test(`source-ahead charge ${field} rejects an actual qualifying payment without product/role/receipt changes`,t=>{
 const f=fixture(t),charge={...f.activity.charge,[field]:field==='cycle'?2:field==='days'?2:field==='last'?'2099-12-31':[100001]};f.write(charge);const before=f.sql(),row=structuredClone(f.p.row),pending=structuredClone(f.p.peek('activity'));
 assert.equal(f.call(12302,{type:0,reward_id:2}).res,0);assert.deepEqual(f.sql(),before);assert.deepEqual({...f.p.row},row);assert.deepEqual({...f.repo.getRole(f.p.rid)},row);assert.deepEqual(f.p.peek('activity'),pending);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);
});
for(const cmd of [19103,12302])test(`charge partial SQL failure restores rewards/qualification/row/pending then retries ${cmd}`,t=>{
 const f=fixture(t);f.write({...f.activity.charge,days:0,last:'',his:[]});f.cold();if(cmd===19103){const root=f.p.read('activity');root.charge.days=1;root.charge.last=today;f.p.markDirty('activity');}
 const before=f.sql(),pending=structuredClone(f.p.read('activity')),row=structuredClone(f.p.row),save=f.repo.saveModule.bind(f.repo);let reached=false;
 f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='activity'){reached=true;throw Error('charge-partial');}};
 const args=cmd===19103?{id:100001}:{type:0,reward_id:2};assert.equal(f.call(cmd,args).res,0);assert.ok(reached);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.peek('activity'),pending);assert.deepEqual({...f.p.row},row);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);f.repo.saveModule=save;assert.equal(f.call(cmd,args).res,1);assert.equal(f.repo.loadModule(f.p.rid,'activity').charge.days,1);
});
for(const kind of ['same-cycle-days','last','delete'])test(`background cannot lose charge progress ${kind}`,t=>{
 const f=fixture(t);assertChargeState(f.p);f.write({...f.activity.charge,days:2,last:'2099-12-31'});const pending=structuredClone(f.activity);if(kind==='same-cycle-days')pending.charge.last='2099-12-31';if(kind==='last')pending.charge.days=2;if(kind==='delete')delete pending.charge;f.p.set('activity',pending);const before=f.sql();assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);
});
