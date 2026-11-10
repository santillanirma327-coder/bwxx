import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
function fixture(t:TestContext){const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'module-source',zoneId:1});const make=()=>new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'来源事务',lev:160,career:0,sex:1,realm:0,gold:0}));const p=make();p.set('wallet',{res:{'-3':1000}});p.set('bag',{items:[],next_id:1000});assert.ok(p.flush(true));const write=(v:unknown)=>db.run("UPDATE role_module SET data=? WHERE rid=? AND module='wallet'",JSON.stringify(v),p.rid);return{db,repo,p,make,write};}
for(const mode of ['get','read','batch','set'])test(`source capture through ${mode} retains pre-mutation SQL rather than pending`,t=>{
 const f=fixture(t),p=new Player(f.repo,f.repo.getRole(f.p.rid)!);
 if(mode==='get')p.get('wallet',()=>({}));if(mode==='read')p.read('wallet');if(mode==='batch')p.readMany(['wallet','bag']);if(mode==='set')p.set('wallet',{res:{'-3':1100}});
 if(mode!=='set'){p.read<any>('wallet').res['-3']+=100;p.markDirty('wallet');}p.assertModuleSource('wallet');assert.ok(p.flush(true));assert.equal(f.repo.loadModule<any>(p.rid,'wallet',null).res['-3'],1100);
 f.write({res:{'-3':900}});assert.throws(()=>p.assertModuleSource('wallet'),/来源已变化/);assert.equal(p.saveAll(),false);assert.equal(f.repo.loadModule<any>(p.rid,'wallet',null).res['-3'],900);
});
test('a real second Player debit conflicts with an old warmed object even after legitimate pending gain',t=>{
 const f=fixture(t),old=f.p;old.assertModuleSource('wallet');old.read<any>('wallet').res['-3']+=50;old.markDirty('wallet');const peer=new Player(f.repo,f.repo.getRole(old.rid)!);peer.read<any>('wallet').res['-3']-=100;peer.markDirty('wallet');assert.ok(peer.flush(true));assert.equal(old.flush(true),false);assert.equal(f.repo.loadModule<any>(old.rid,'wallet',null).res['-3'],900);assert.equal(old.read<any>('wallet').res['-3'],1050);
});
test('failed cross-player batch leaves every SQL row and source baseline intact for repaired retry',t=>{
 const f=fixture(t),peer=f.make();f.p.assertModuleSource('wallet');f.write({res:{'-3':900}});const before=f.db.all('SELECT * FROM role_module ORDER BY rid,module');
 const changes=[{player:peer,modules:{proof:{keep:1}}},{player:f.p,modules:{wallet:{res:{'-3':1200}}}}];assert.throws(()=>Player.commitModuleBatch(f.repo,changes),/来源已变化/);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),before);assert.equal(peer.read('proof'),undefined);
 f.write({res:{'-3':1000}});Player.commitModuleBatch(f.repo,changes);f.p.assertModuleSource('wallet');assert.equal(f.p.read<any>('wallet').res['-3'],1200);assert.ok(f.p.saveAll());
});
test('partial flush cannot advance a source fingerprint before durable commit',t=>{
 const f=fixture(t);f.p.assertModuleSource('wallet');f.p.set('wallet',{res:{'-3':1200}});f.p.set('proof',{keep:2});const save=f.repo.saveModule.bind(f.repo);let writes=0;
 f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('source-flush');};assert.equal(f.p.flush(true),false);f.p.assertModuleSource('wallet');assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-3'],1000);
 f.repo.saveModule=save;assert.ok(f.p.flush(true));f.p.assertModuleSource('wallet');assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-3'],1200);
});
test('afterCommit pending gain uses the newly saved baseline and remains independently flushable',t=>{
 const f=fixture(t);f.p.assertModuleSource('wallet');f.p.commitMutation(()=>{f.p.set('wallet',{res:{'-3':1100}});f.p.afterCommit(()=>{f.p.read<any>('wallet').res['-3']+=25;f.p.markDirty('wallet');});});
 assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-3'],1100);assert.equal(f.p.read<any>('wallet').res['-3'],1125);f.p.assertModuleSource('wallet');assert.ok(f.p.flush(true));assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-3'],1125);
});
test('source checking accepts equal JSON formatting repair but refuses deleted or newly inserted durable data',t=>{
 const f=fixture(t);f.p.assertModuleSource('wallet');f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='wallet'",'{ "res" : { "-3":1000 } }',f.p.rid);f.p.assertModuleSource('wallet');
 f.db.run("DELETE FROM role_module WHERE rid=? AND module='wallet'",f.p.rid);assert.throws(()=>f.p.assertModuleSource('wallet'),/来源已变化/);
 const p=f.make();p.get('wallet',()=>({res:{}}));f.repo.saveModule(p.rid,'wallet',{res:{'-3':10}});assert.throws(()=>p.assertModuleSource('wallet'),/来源已变化/);
});
