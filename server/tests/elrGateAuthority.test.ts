import assert from 'node:assert/strict';import {test} from 'node:test';import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {World} from '../src/game/world.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {ElrModule,getElr} from '../src/game/modules/activity/kingdom.ts';import {countItem} from '../src/game/services/item.ts';const data=new GameData('data/config');
function fixture(t){const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'elr-gate-test',zoneId:1});let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'幻境通层',lev:180,career:0,sex:1,realm:1,gold:0}));const world=new World({...WORLD_DEPS(data),repo}),packets=[],session={player:p,world,send:(cmd,data)=>packets.push({cmd,data:structuredClone(data)})},handlers=new Map();new ElrModule().register({on:(cmd,h)=>handlers.set(cmd,h)});const good=getElr({world},p);good.set_award=1;good.award_sel=0;p.set('bag',{items:[],next_id:1});p.flush(true);return{db,repo,world,session,get p(){return p;},good:structuredClone(good),sql:()=>db.all('SELECT * FROM role_module ORDER BY module'),call(){packets.length=0;handlers.get(20605)({cmd:20605,data:{index:1,op_type:3},world,session,reply:session.send});return packets.findLast(p=>p.cmd===20605)?.data;},write(v){db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(v),p.rid,'elr');},cold(){p=new Player(repo,repo.getRole(p.rid));session.player=p;},packets};}
for(const module of ['elr','bag'])test(`gate partial ${module} failure returns only refusal and preserves original pending/SQL then retries`,t=>{const f=fixture(t),before=f.sql(),pending=structuredClone(f.p.read('elr')),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);if(args[1]===module)throw Error('gate-partial');};assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('elr'),pending);assert.equal(countItem(f.p,1000050),0);assert.deepEqual(f.packets.map(p=>p.cmd),[20605]);f.repo.saveModule=save;assert.equal(f.call().res,1);assert.equal(f.repo.loadModule(f.p.rid,'elr').layer,2);assert.equal(countItem(new Player(f.repo,f.repo.getRole(f.p.rid)),1000050),10);});
for(const source of ['warm','cold','pending'])for(const value of [{total:'bad'},{award_sel:999999},{set_award:'1'},{total:2147483647}])test(`gate bad transition evidence ${source}/${JSON.stringify(value)} never mutates`,t=>{const f=fixture(t),bad={...f.good,...value};if(source==='pending')f.p.set('elr',bad);else{f.write(bad);if(source==='cold')f.cold();}const before=f.sql(),pending=structuredClone(f.p.read('elr'));assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('elr'),pending);assert.equal(countItem(f.p,1000050),0);assert.deepEqual(f.packets.map(p=>p.cmd),[20605]);});
test('healthy original gate durably advances one layer and grants configured10pills before success',t=>{const f=fixture(t);assert.equal(f.call().res,1);assert.equal(f.repo.loadModule(f.p.rid,'elr').layer,2);assert.equal(f.repo.loadModule(f.p.rid,'elr').total,1);assert.equal(countItem(new Player(f.repo,f.repo.getRole(f.p.rid)),1000050),10);});

import {LoginModule} from '../src/game/modules/login.ts';
import {Session} from '../src/game/session.ts';
import {assertElrShopState} from '../src/game/services/elrShopStateValidation.ts';
import {assertElrGateSave} from '../src/game/services/elrGateStateValidation.ts';
function invoke(f,args,cmd=20605){
 const handlers=new Map();new ElrModule().register({on:(id,h)=>handlers.set(id,h)});f.packets.length=0;
 handlers.get(cmd)({cmd,data:args,world:f.world,session:f.session,reply:f.session.send});
 return f.packets.findLast(p=>p.cmd===cmd)?.data;
}
for(const source of ['warm','pending'])test(`durable total ahead of ${source} cannot be overwritten`,t=>{
 const f=fixture(t);f.write({...f.good,total:100});if(source==='pending')f.p.set('elr',structuredClone(f.good));
 const before=f.sql(),pending=structuredClone(f.p.read('elr'));assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('elr'),pending);assert.deepEqual(f.packets.map(p=>p.cmd),[20605]);
});
for(const mode of ['flush','saveAll','mutation','batch','repo'])test(`shared elr guard retains durable gate total through ${mode}`,t=>{
 const f=fixture(t);assertElrShopState(f.p);getElr({world:f.world},f.p);f.write({...f.good,total:100});f.p.markDirty('elr');const before=f.sql();
 if(mode==='flush')assert.equal(f.p.flush(true),false);if(mode==='saveAll')assert.equal(f.p.saveAll(),false);
 if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>{}));
 if(mode==='batch')assert.throws(()=>Player.commitModuleBatch(f.repo,[{player:f.p,modules:{elr:f.good}}]));
 if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'elr',f.good));assert.deepEqual(f.sql(),before);
});
for(const source of ['warm','cold','pending'])for(const cmd of [10006,10007])test(`gate source blocks role binding and takeover ${source}/${cmd}`,async t=>{
 const f=fixture(t),world=f.world,session=new Session({id:'gate-new',close(){}},{sendFrame(){}},world);
 session.account=f.repo.getAccountById(f.p.row.account_id);session.state=1;world.addSession(session);
 const previous=new Session({id:'gate-old',close(){}},{sendFrame(){}},world);if(source!=='cold'){previous.player=f.p;previous.account=session.account;world.addSession(previous);world.addOnline(previous);}
 if(source==='pending')f.p.set('elr',{...f.good,total:'bad'});else f.write({...f.good,total:'bad'});
 const before=f.sql(),packets=[],handlers=new Map();new LoginModule().register({on:(id,h)=>handlers.set(id,h)});
 const ctx={session,world,cmd,data:{rid:f.p.rid},reply:(_cmd,payload)=>packets.push(payload)};
 await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/幻境商店存档异常/);
 assert.equal(session.player,null);assert.deepEqual(f.sql(),before);assert.equal(world.getOnline(f.p.rid),source==='cold'?undefined:previous);
 if(source==='pending')f.p.set('elr',structuredClone(f.good));else f.write(f.good);
 await handlers.get(cmd)(ctx);assert.equal(packets.at(-1).code,1);assert.equal(world.getOnline(f.p.rid),session);
});
for(const source of ['warm','cold','pending'])test(`actual reward bag ${source} rejects corruption before any gate effect`,t=>{
 const f=fixture(t);if(source==='pending')f.p.set('bag',{items:'bad',next_id:1});else{f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{"items":"bad","next_id":1}',f.p.rid,'bag');if(source==='cold')f.cold();}
 const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[20605]);
});
for(const source of ['warm','cold'])test(`unreadable actual SQL ${source} cannot be replaced by old cache or defaults`,t=>{
 const f=fixture(t);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{bad',f.p.rid,'elr');if(source==='cold')f.cold();const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[20605]);
});
test('reward uint32 overflow rolls back layer total bag and every notification',t=>{
 const f=fixture(t);f.p.set('bag',{items:[{id:1,base_id:1000050,num:0xffffffff,bind:1}],next_id:2});assert.ok(f.p.flush(true));const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.equal(countItem(f.p,1000050),0xffffffff);assert.deepEqual(f.packets.map(p=>p.cmd),[20605]);
});
for(const [sel,bid,num] of [[0,1000050,10],[1,1000420,50],[2,2000064,5]])test(`original reward choice ${sel} is exact and preserves total/shop/metadata`,t=>{
 const f=fixture(t);f.p.set('elr',{...f.good,total:10,award_sel:sel,shop:{'1':5,'999999':2},metadata:{keep:7}});assert.ok(f.p.flush(true));
 const pending=f.p.read('elr');pending.total=12;f.p.markDirty('elr');assert.equal(f.call().res,1);const saved=f.repo.loadModule(f.p.rid,'elr');
 assert.equal(saved.total,13);assert.equal(saved.layer,2);assert.deepEqual(saved.shop,{'1':5,'999999':2});assert.deepEqual(saved.metadata,{keep:7});assert.equal(countItem(new Player(f.repo,f.repo.getRole(f.p.rid)),bid),num);
 const popup=f.packets.find(p=>p.cmd===17021)?.data;assert.deepEqual(popup,{notice_type:5,list:[{base_id:bid,num}]});
});
test('unselected legacy unknown safe reward metadata stays untouched and grants no phantom reward',t=>{
 const f=fixture(t);f.p.set('elr',{...f.good,set_award:0,award_sel:999999});assert.ok(f.p.flush(true));assert.equal(f.call().res,1);assert.equal(f.repo.loadModule(f.p.rid,'elr').award_sel,999999);assert.equal(countItem(f.p,1000050),0);assert.ok(!f.packets.some(p=>p.cmd===17021));
});
test('original layer reset retains total and shop evidence',t=>{
 const f=fixture(t);f.p.set('elr',{...f.good,layer:10,total:30,shop:{'1':5}});f.p.set('bag',{items:[{id:1,base_id:79,num:1,bind:1}],next_id:2});assert.ok(f.p.flush(true));
 assert.equal(invoke(f,{reset_type:2},20609).res,1);assert.ok(f.p.flush(true));assert.equal(f.repo.loadModule(f.p.rid,'elr').layer,1);assert.equal(f.repo.loadModule(f.p.rid,'elr').total,30);assert.deepEqual(f.repo.loadModule(f.p.rid,'elr').shop,{'1':5});assert.equal(countItem(f.p,79),0);
});
test('reward flip and fight keep original currency gains and durable duplicate refusal',t=>{
 const f=fixture(t);const cells=f.p.read('elr').cells,money=cells.findIndex(c=>c.event_type===4)+1,fight=cells.findIndex(c=>c.event_type===1)+1;
 assert.equal(invoke(f,{index:money,op_type:1}).res,1);assert.equal(f.repo.loadModule(f.p.rid,'elr').money,20);
 const before=f.sql();assert.equal(invoke(f,{index:money,op_type:1}).msg,'格子不可翻开');assert.deepEqual(f.sql(),before);
 assert.equal(invoke(f,{index:fight,op_type:1}).res,1);assert.equal(f.repo.loadModule(f.p.rid,'elr').cells[fight-1].status,3);
 assert.equal(invoke(f,{index:fight,op_type:2}).res,1);const saved=f.repo.loadModule(f.p.rid,'elr');assert.equal(saved.money,50);assert.equal(saved.gualing,1);assert.equal(saved.cells[fight-1].status,4);
 assert.equal(invoke(f,{index:fight,op_type:2}).msg,'战斗事件状态错误');
});
test('business refusal on missing legacy save restores defaults and dirty state',t=>{
 const f=fixture(t);f.db.run('DELETE FROM role_module WHERE rid=? AND module=?',f.p.rid,'elr');f.cold();const before=f.sql(),dirty=f.p.dirtyCount;
 assert.equal(invoke(f,{index:0,op_type:1}).msg,'格子不存在');assert.deepEqual(f.sql(),before);assert.equal(f.p.read('elr'),undefined);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.packets.map(p=>p.cmd),[20605]);
});
test('partial write preserves legitimate pre-existing pending state dirty set and role row',t=>{
 const f=fixture(t);f.p.set('elr',{...f.good,total:4});f.p.set('settings',{keep:7});const before=f.sql(),dirty=f.p.dirtyCount,row=structuredClone(f.p.row),pending=structuredClone(f.p.read('elr')),save=f.repo.saveModule.bind(f.repo);
 f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='bag')throw Error('partial-with-pending');};assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('elr'),pending);assert.deepEqual({...f.p.row},row);assert.equal(f.p.dirtyCount,dirty);
 f.repo.saveModule=save;assert.equal(f.call().res,1);assert.equal(f.repo.loadModule(f.p.rid,'elr').total,5);assert.deepEqual(f.repo.loadModule(f.p.rid,'settings'),{keep:7});assert.equal(countItem(new Player(f.repo,f.repo.getRole(f.p.rid)),1000050),10);
});
test('post-commit push failure leaves one success and one durable reward',t=>{
 const f=fixture(t),send=f.session.send;f.session.send=(cmd,data)=>{if(cmd===20606)throw Error('gate-notify');send(cmd,data);};assert.equal(f.call().res,1);assert.deepEqual(f.packets.filter(p=>p.cmd===20605).map(p=>p.data.res),[1]);assert.equal(f.repo.loadModule(f.p.rid,'elr').total,1);assert.equal(countItem(new Player(f.repo,f.repo.getRole(f.p.rid)),1000050),10);
});
test('missing legacy optional fields are accepted without changing original object',()=>{const legacy={metadata:{keep:7}};assertElrGateSave(legacy);assert.deepEqual(legacy,{metadata:{keep:7}});assertElrGateSave({set_award:1});});
for(const [cmd,args,field,value] of [[20603,{diff:1},'set_mod',1],[20604,{select_award:1},'set_award',1]])test(`original selection ${cmd} is durable and refreshes native board before next action`,t=>{
 const f=fixture(t);f.p.set('elr',{...f.good,set_mod:0,set_award:0});assert.ok(f.p.flush(true));
 assert.equal(invoke(f,args,cmd).res,1);const saved=f.repo.loadModule(f.p.rid,'elr'),snapshot=f.packets.find(p=>p.cmd===20601)?.data;assert.equal(saved[field],value);assert.equal(snapshot[cmd===20603?'is_set_mod':'is_set_award'],1);
 if(cmd===20603)assert.equal(snapshot.diff,1);else assert.equal(saved.award_sel,1);
});
for(const cmd of [20603,20604])test(`partial selection ${cmd} cannot publish success or board defaults`,t=>{
 const f=fixture(t),before=f.sql(),pending=structuredClone(f.p.read('elr')),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='elr')throw Error('selection-partial');};
 assert.equal(invoke(f,cmd===20603?{diff:1}:{select_award:1},cmd).res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('elr'),pending);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
});
test('portal snapshot tells original client the newly committed layer',t=>{const f=fixture(t);assert.equal(f.call().res,1);const snapshot=f.packets.find(p=>p.cmd===20601)?.data;assert.equal(snapshot.layer,2);assert.equal(snapshot.is_set_award,1);assert.equal(snapshot.event_list.length,25);});
