import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {createHero} from '../src/game/services/heroState.ts';
import {duanState,duanSave} from '../src/game/services/duanState.ts';import {startDuanMatch,settleDuanMatch,replayDuanRecord,duanPendingResult,cancelDuanMatch} from '../src/game/services/duanMatches.ts';
import {duanSinglePaidKey,duanSingleReservedKey} from '../src/game/services/duanSingleRewards.ts';import {duanCombatDigest} from '../src/game/services/duanCombatEvidence.ts';
const anchor=1793635200,award=[{base_id:63,num:2000},{base_id:20,num:20},{base_id:62,num:20}];
function fixture(t:TestContext,king=false,lose=false){
 const db=new Db(':memory:'),data=new GameData('data/config');let repo=new Repo(db),now=anchor+(king?19:9)*86400+3600;t.after(()=>db.close());
 function role(name:string,lev:number){const a=repo.findOrCreateAccount({account:name,zoneId:1}),row=repo.createRole({accountId:a.id,zoneId:1,name,lev:160,career:0,sex:1,realm:0,gold:0}),p=new Player(repo,row,()=>now);p.set('hero',{heroes:[createHero(105010,1,lev,lev===100?6:1),createHero(105020,2,lev,lev===100?6:1)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':6000}});p.set('bag',{items:[],next_id:1000});assert.ok(p.flush(true));return p;}
 let p=role('实际单场本人',lose?1:100);const defender=role('真实单场防守',lose?100:1),world:any={deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,worldLevel:160,openTime:anchor}},now:()=>now,getOnline(){},log:{error(){}}},ctx:any={world,session:{world,get player(){return p;}},cmd:14302,data:{sys_type:1,type:0,is_skip:0},reply(){}};
 if(king)for(const player of [p,defender]){const own={...ctx,session:{world,player}},s=duanState(own);s.initialLevel=s.progress.level=s.progress.maxLevel=18;s.teams={20:{1:1},21:{2:2}};player.commitMutation(()=>duanSave(own,s));}
 return{db,data,ctx,world,defender,get repo(){return repo;},get p(){return p;},start:()=>startDuanMatch(ctx),settle:()=>settleDuanMatch(ctx),advance(n=3){now+=n;},clock(n:number){now=n;},cold(fresh=false){if(fresh){repo=new Repo(db);world.deps.repo=repo;}p=new Player(repo,repo.getRole(p.rid)!,()=>now);},state:()=>duanState(ctx),balances:()=>Object.fromEntries([-77,-76,-80].map(key=>[key,p.read<any>('wallet').res[key]??0])),sql:()=>({modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),records:db.all('SELECT * FROM battle_record ORDER BY id'),globals:db.all('SELECT * FROM global_kv ORDER BY k')}),fight(){this.start();now+=3;return this.settle()!;}};
}
test('real ordinary match pays the complete original bundle once, and14306/history/reconnect only describe that payment',t=>{
 const f=fixture(t);f.start();assert.deepEqual(f.balances(),{'-77':0,'-76':0,'-80':0});f.advance();const b=f.settle()!;assert.ok(b.win);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});assert.deepEqual(duanPendingResult(f.ctx)!.award,award);assert.deepEqual(f.p.read<any>('bag').items,[]);const before=f.sql();assert.equal(f.settle(),undefined);f.cold(true);assert.deepEqual(replayDuanRecord(f.ctx,b.recordIds[0],true).type,101);assert.deepEqual(f.sql(),before);replayDuanRecord(f.ctx,b.recordIds[0]);assert.equal(duanPendingResult(f.ctx),undefined);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});
});
for(const lose of [false,true])test('actual king '+(lose?'loss':'victory')+' with two encounter records pays exactly one whole-match bundle',t=>{
 const f=fixture(t,true,lose),b=f.fight();assert.equal(b.kind,2);assert.equal(b.recordIds.length,2);assert.equal(b.win,!lose);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});assert.deepEqual(duanPendingResult(f.ctx)!.award,award);const before=f.sql();for(const id of b.recordIds)replayDuanRecord(f.ctx,id,true);assert.deepEqual(f.sql(),before);replayDuanRecord(f.ctx,b.recordIds[0]);f.cold(true);assert.equal(duanPendingResult(f.ctx)!.record_ids.length,1);assert.deepEqual(duanPendingResult(f.ctx)!.award,award);replayDuanRecord(f.ctx,b.recordIds[1]);assert.equal(duanPendingResult(f.ctx),undefined);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});
});
test('an invalid last descriptor refuses pairing rather than consuming a chance for a partial bundle',t=>{
 const f=fixture(t);f.data.record<any>('kfdan_data','1',15)!.val='[{63,1,2000},{20,1,20},{62,1,0}]';const before=f.sql();assert.throws(()=>f.start());assert.deepEqual(f.sql(),before);
});
test('wallet uint32 overflow rolls back all three resources/records/progress and exact-limit retry pays once',t=>{
 const f=fixture(t);f.p.commitMutation(()=>f.p.set('wallet',{res:{'-3':6000,'-77':0xffffffff-1999}}));f.start();f.advance();const before=f.sql();assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);f.p.commitMutation(()=>f.p.set('wallet',{res:{'-3':6000,'-77':0xffffffff-2000,'-76':0xffffffff-20,'-80':0xffffffff-20}}));f.cold(true);assert.ok(f.settle());assert.deepEqual(f.balances(),{'-77':0xffffffff,'-76':0xffffffff,'-80':0xffffffff});assert.equal(f.settle(),undefined);
});

test('a real three-encounter king defeat pays one bundle, not three copies',t=>{
 const f=fixture(t,true);for(const [p,second]of [[f.p,1],[f.defender,200]] as const){const saved=structuredClone(p.read<any>('hero'));saved.heroes[1]=createHero(105020,2,second,second===1?1:6);p.commitMutation(()=>p.set('hero',saved));}const b=f.fight();assert.equal(b.recordIds.length,3);assert.equal(b.win,false);assert.deepEqual(b.recordIds.map(id=>f.repo.getBattleRecord(1,id)!.result),[1,0,0]);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});assert.deepEqual(duanPendingResult(f.ctx)!.award,award);assert.equal(f.db.get<any>("SELECT count(*) n FROM global_kv WHERE k LIKE 'duan:single-paid:%'").n,1);
});
test('an actual ordinary defeat receives the same explicit local participation bundle',t=>{
 const f=fixture(t,false,true),b=f.fight();assert.equal(b.win,false);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});assert.deepEqual(duanPendingResult(f.ctx)!.award,award);
});
test('cancel keeps the sealed nonce but pays nothing; the next match earns its own bundle',t=>{
 const f=fixture(t),r=f.start().match!.prepared.singleReward!;cancelDuanMatch(f.ctx);assert.match(f.repo.getGlobal(duanSingleReservedKey(r))!,/^[a-f0-9]{64}$/);assert.equal(f.repo.getGlobal(duanSinglePaidKey(r)),undefined);assert.deepEqual(f.balances(),{'-77':0,'-76':0,'-80':0});const b=f.fight();assert.equal(b.nonce,2);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});
});
for(const val of [undefined,'','[]','[{63,1,2000},{20,1,20}]','[{63,1,2000},{20,0,20},{62,1,20}]','[{63,1,2000},{8001001,1,20},{62,1,20}]','[{63,1,-1},{20,1,20},{62,1,20}]','[{63,1,2000},{20,1,20},{62,1,2147483648}]'])test('complete bundle rejects invalid pool '+String(val)+' without quota or writes',t=>{
 const f=fixture(t);f.data.record<any>('kfdan_data','1',15)!.val=val;const before=f.sql();assert.throws(()=>f.start());assert.deepEqual(f.sql(),before);
});
for(const resource of [-76,-80])test('late resource '+resource+' overflow never leaves earlier bundle resources or a record paid',t=>{
 const f=fixture(t);f.p.commitMutation(()=>f.p.set('wallet',{res:{'-3':6000,[resource]:0xffffffff-19}}));f.start();f.advance();const before=f.sql();assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.ok(f.state().match);
});
for(const part of ['wallet','record','paid','module'])test('partial '+part+' SQL restores all resources/encounters/claim and freshRepo retries exactly once',t=>{
 const f=fixture(t,true);f.start();f.advance();const before=f.sql(),save=f.repo.saveModule.bind(f.repo),insert=f.repo.insertBattleRecord.bind(f.repo),global=f.repo.setGlobal.bind(f.repo);
 if(part==='record')f.repo.insertBattleRecord=(...args)=>{const id=insert(...args);if(args[2].duan.index===2)throw Error('partial-second-encounter');return id;};else if(part==='paid')f.repo.setGlobal=(...args)=>{global(...args);throw Error('partial-paid');};else f.repo.saveModule=(...args)=>{save(...args);if(args[1]===(part==='wallet'?'wallet':'kfLol'))throw Error('partial-module');};assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.deepEqual(f.balances(),{'-77':0,'-76':0,'-80':0});f.repo.saveModule=save;f.repo.insertBattleRecord=insert;f.repo.setGlobal=global;f.cold(true);assert.ok(f.settle());assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});assert.equal(f.sql().records.length,2);assert.equal(f.settle(),undefined);
});
for(const source of ['wallet-sql','wallet-pending','wallet-newer','bag-sql'])test(source+' cannot be normalized while paying a prepared bundle',t=>{
 const f=fixture(t);f.start();f.advance();if(source==='wallet-pending')f.p.set('wallet',null);else if(source==='bag-sql')f.db.run("UPDATE role_module SET data='null' WHERE rid=? AND module='bag'",f.p.rid);else f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='wallet'",source==='wallet-newer'?JSON.stringify({res:{'-3':100}}):'null',f.p.rid);const before=f.sql();assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.ok(f.state().match);
});
for(const evidence of ['seal','paid','orphan','seal-missing','paid-missing'])test('bad '+evidence+' refuses reads and warm/freshRepo background saves without rewriting it',t=>{
 const f=fixture(t),b=f.fight(),r=b.singleReward!,key=evidence.startsWith('seal')?duanSingleReservedKey(r):duanSinglePaidKey(r);if(evidence.endsWith('missing'))f.db.run('DELETE FROM global_kv WHERE k=?',key);else f.repo.setGlobal(evidence==='orphan'?key+'0':key,'bad');const before=f.sql();for(const fresh of [false,true]){if(fresh)f.cold(true);assert.throws(()=>f.state());f.p.set('kfLol',structuredClone(f.p.read('kfLol')));assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);}assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});
});
test('recomputed cold duplicate and digest cannot change the independently sealed bundle',t=>{
 const f=fixture(t);f.start();const s=structuredClone(f.p.read<any>('kfLol')),p=s.match.prepared;p.singleReward.items[0].num=200000;for(const record of p.records)record.singleReward=structuredClone(p.singleReward);const {digest,...payload}=p;p.digest=duanCombatDigest(payload);f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='kfLol'",JSON.stringify(s),f.p.rid);f.cold(true);f.advance();const before=f.sql();assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.deepEqual(f.balances(),{'-77':0,'-76':0,'-80':0});
});
test('a changed or broken live config does not rewrite a cold sealed promise',t=>{
 const f=fixture(t);f.start();f.data.record<any>('kfdan_data','1',15)!.val='broken';f.cold(true);f.advance();const b=f.settle()!;assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});assert.deepEqual(duanPendingResult(f.ctx)!.award,award);replayDuanRecord(f.ctx,b.recordIds[0]);f.data.record<any>('kfdan_data','1',15)!.val='[{63,1,4000},{20,1,40},{62,1,40}]';f.fight();assert.deepEqual(f.balances(),{'-77':6000,'-76':60,'-80':60});
});
test('legacy WIP pending fights retain their old empty award instead of receiving a retroactive bundle',t=>{
 const f=fixture(t);f.start();const s=structuredClone(f.p.read<any>('kfLol')),p=s.match.prepared;f.db.run('DELETE FROM global_kv WHERE k=?',duanSingleReservedKey(p.singleReward));delete p.singleReward;for(const record of p.records)delete record.singleReward;const {digest,...payload}=p;p.digest=duanCombatDigest(payload);f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='kfLol'",JSON.stringify(s),f.p.rid);f.cold(true);f.advance();const b=f.settle()!;assert.equal(b.singleReward,undefined);assert.deepEqual(f.balances(),{'-77':0,'-76':0,'-80':0});assert.deepEqual(duanPendingResult(f.ctx)!.award,[]);assert.equal(f.sql().globals.length,0);
});
test('old reserved combat pays once across the season cutoff and remains owned in the next-season archive',t=>{
 const f=fixture(t);f.start();const end=f.state().season.end;f.clock(end+10);const b=f.settle()!;f.cold(true);const next=f.state();assert.equal(next.season.id,2);assert.equal(next.archive[0].battles![0].nonce,b.nonce);assert.deepEqual(duanPendingResult(f.ctx)!.award,award);const before=f.sql();replayDuanRecord(f.ctx,b.recordIds[0],true);assert.deepEqual(f.sql(),before);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});
});

test('partial reservation seal write consumes neither opportunity nor resources and retries with the same nonce',t=>{
 const f=fixture(t),before=f.sql(),set=f.repo.setGlobal.bind(f.repo);f.repo.setGlobal=(...args)=>{set(...args);throw Error('partial-seal');};assert.throws(()=>f.start());assert.deepEqual(f.sql(),before);f.repo.setGlobal=set;const b=f.fight();assert.equal(b.nonce,1);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});
});
test('a cold SQL rollback to an old paid reservation leaves its orphan payment instead of paying the bundle twice',t=>{
 const f=fixture(t);f.start();const reserved=structuredClone(f.p.read('kfLol'));f.advance();f.settle();f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='kfLol'",JSON.stringify(reserved),f.p.rid);f.cold(true);const before=f.sql();assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.deepEqual(f.balances(),{'-77':2000,'-76':20,'-80':20});
});
