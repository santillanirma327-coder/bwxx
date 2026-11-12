import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {createHero} from '../src/game/services/heroState.ts';
import {configureMirrorOccurrence,mirrorSource} from '../src/game/services/duanMirrorState.ts';import {startMirrorMatch,settleMirrorMatch,replayMirrorRecord,mirrorPendingResult,cancelMirrorMatch} from '../src/game/services/duanMirrorMatches.ts';
import {mirrorSinglePaidKey,mirrorSingleReservedKey} from '../src/game/services/duanMirrorSingleRewards.ts';import {duanCombatDigest} from '../src/game/services/duanCombatEvidence.ts';
const start=1794326400,event={id:'single-reward',start,end:start+86400};
function fixture(t:TestContext,lose=false){
 const db=new Db(':memory:'),data=new GameData('data/config');let repo=new Repo(db);t.after(()=>db.close());let now=start+3600;
 function role(name:string,lev:number){const a=repo.findOrCreateAccount({account:name,zoneId:1}),row=repo.createRole({accountId:a.id,zoneId:1,name,lev:160,career:0,sex:1,realm:0,gold:0}),p=new Player(repo,row,()=>now);p.set('hero',{heroes:[createHero(105010,1,lev,lev===100?6:1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':6000}});p.set('bag',{items:[],next_id:1000});p.set('kfLolMirror',{version:1,events:{[event.id]:{start,end:event.end,observedAt:now,source:1,positions:{1:1,2:-1}}}});assert.ok(p.flush(true));return p;}
 let p=role('单场奖励本人',lose?1:100);role('真实单场对手',lose?100:1);const world:any={deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,worldLevel:160,openTime:start}},now:()=>now,getOnline(){},log:{error(){}}};configureMirrorOccurrence(world,event);const ctx:any={world,session:{world,get player(){return p;}},cmd:14302,data:{sys_type:2,type:0,is_skip:0},reply(){}};
 return{db,get repo(){return repo;},data,ctx,world,get p(){return p;},start:()=>startMirrorMatch(ctx),settle:()=>settleMirrorMatch(ctx),advance(n=3){now+=n;},clock(n:number){now=n;},state:()=>mirrorSource(ctx)!.events[event.id].competition!,cold(fresh=false){if(fresh){repo=new Repo(db);world.deps.repo=repo;}p=new Player(repo,repo.getRole(p.rid)!,()=>now);},paid:()=>db.all("SELECT * FROM global_kv WHERE k LIKE 'mirror:single-paid:%'"),tokens:()=>p.read<any>('bag').items.filter(i=>i.base_id===8001001).reduce((n,i)=>n+i.num,0),sql:()=>({modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),records:db.all('SELECT * FROM battle_record ORDER BY id'),globals:db.all('SELECT * FROM global_kv ORDER BY k')}),win(seen=false){this.start();now+=3;const b=this.settle()!;assert.ok(b.win);if(seen)replayMirrorRecord(ctx,b.recordIds[0]);return b;}};
}
test('actual mirror victory commits six tokens and exact14306 award once, never on reservation/reconnect/history',t=>{
 const f=fixture(t);f.start();assert.equal(f.tokens(),0);f.advance();const b=f.settle()!;assert.equal(b.win,true);assert.equal(f.tokens(),6);assert.deepEqual(mirrorPendingResult(f.ctx)!.award,[{base_id:8001001,num:6}]);const before=f.sql();assert.equal(f.settle(),undefined);f.cold();assert.equal(f.tokens(),6);assert.deepEqual(replayMirrorRecord(f.ctx,b.recordIds[0],true).type,105);assert.deepEqual(f.sql(),before);replayMirrorRecord(f.ctx,b.recordIds[0]);assert.equal(mirrorPendingResult(f.ctx),undefined);assert.equal(f.tokens(),6);
});
test('actual loss earns4 and actual third-win promotion earns10 rather than another6',t=>{
 const loss=fixture(t,true);loss.start();loss.advance();const b=loss.settle()!;assert.equal(b.win,false);assert.equal(loss.tokens(),4);const f=fixture(t);f.win(true);f.win(true);const promoted=f.win();assert.equal(promoted.next.level,2);assert.equal(f.tokens(),22);assert.deepEqual(mirrorPendingResult(f.ctx)!.award,[{base_id:8001001,num:10}]);
});
test('all three original descriptors are validated before consuming a chance',t=>{
 const f=fixture(t);f.data.record<any>('act_kfdan_data','1',15)!.val='[{8001001,1,4},{8001001,1,6},{8001001,1,-1}]';const before=f.sql();assert.throws(()=>f.start());assert.deepEqual(f.sql(),before);assert.equal(f.tokens(),0);
});
test('prepared reward survives a later broken config and cold retry without changing its sealed promise',t=>{
 const f=fixture(t);f.start();f.data.record<any>('act_kfdan_data','1',15)!.val='';f.advance();f.cold();assert.ok(f.settle());assert.equal(f.tokens(),6);assert.deepEqual(mirrorPendingResult(f.ctx)!.award,[{base_id:8001001,num:6}]);
});
test('final signed bag/instance overflow rolls back record/progress/reward together and exact-limit retry pays once',t=>{
 const f=fixture(t);f.p.commitMutation(()=>f.p.set('bag',{items:[{id:1000,base_id:8001001,num:0x7fffffff-5,bind:1}],next_id:1001}));f.start();f.advance();const before=f.sql();assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.ok(f.state().match);f.p.commitMutation(()=>f.p.set('bag',{items:[{id:1000,base_id:8001001,num:0x7fffffff-6,bind:1}],next_id:1001}));assert.ok(f.settle());assert.equal(f.tokens(),0x7fffffff);assert.equal(f.settle(),undefined);
 const g=fixture(t);g.p.commitMutation(()=>g.p.set('bag',{items:[],next_id:0x80000000}));g.start();g.advance();const invalid=g.sql();assert.throws(()=>g.settle());assert.deepEqual(g.sql(),invalid);assert.equal(g.tokens(),0);
});

test('cancelled pairing has no award/receipt and the next nonce can earn its own reward normally',t=>{
 const f=fixture(t);f.start();cancelMirrorMatch(f.ctx);assert.equal(f.tokens(),0);assert.equal(f.paid().length,0);const b=f.win();assert.equal(b.nonce,2);assert.equal(f.tokens(),6);assert.equal(f.paid().length,1);
});
for(const bad of [undefined,'','[]','[{8001001,1,4},{8001001,1,6}]','[{8001001,1,4},{8001001,0,6},{8001001,1,10}]','[{8001001,1,4},{2,1,6},{8001001,1,10}]','[{8001001,1,4},{8001001,1,0},{8001001,1,10}]','[{8001001,1,4},{8001001,1,6},{8001001,1,2147483648}]'])test('invalid complete mirror single pool '+String(bad)+' does not consume a chance',t=>{
 const f=fixture(t);f.data.record<any>('act_kfdan_data','1',15)!.val=bad;const before=f.sql();assert.throws(()=>f.start());assert.deepEqual(f.sql(),before);
});
for(const part of ['bag','global','record','module'])test('partial '+part+' write rolls back payment/journal/record and an actual freshRepo retry grants once',t=>{
 const f=fixture(t);f.start();f.advance();const before=f.sql(),save=f.repo.saveModule.bind(f.repo),global=f.repo.setGlobal.bind(f.repo),insert=f.repo.insertBattleRecord.bind(f.repo);
 if(part==='global')f.repo.setGlobal=(...args)=>{global(...args);throw Error('partial-payment');};else if(part==='record')f.repo.insertBattleRecord=(...args)=>{insert(...args);throw Error('partial-record');};else f.repo.saveModule=(...args)=>{save(...args);if(args[1]===(part==='bag'?'bag':'kfLolMirror'))throw Error('partial-module');};
 assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.equal(f.tokens(),0);assert.ok(f.state().match);f.repo.saveModule=save;f.repo.setGlobal=global;f.repo.insertBattleRecord=insert;f.cold(true);assert.ok(f.settle());assert.equal(f.tokens(),6);assert.equal(f.sql().records.length,1);assert.equal(f.paid().length,1);assert.equal(f.settle(),undefined);
});
for(const damage of ['sql-bag','pending-bag','sql-wallet','newer-bag'])test(damage+' cannot be hidden by a prepared match or become a default reward inventory',t=>{
 const f=fixture(t);f.start();f.advance();if(damage==='pending-bag')f.p.set('bag',null);else if(damage==='sql-wallet')f.db.run("UPDATE role_module SET data='null' WHERE rid=? AND module='wallet'",f.p.rid);else f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='bag'",damage==='newer-bag'?JSON.stringify({items:[{id:1000,base_id:8001001,num:100,bind:1}],next_id:1001}):'null',f.p.rid);const before=f.sql();assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.ok(f.state().match);
});
for(const damage of ['missing','changed','orphan'])test(damage+' payment evidence refuses owning reads and background saves without normalizing it',t=>{
 const f=fixture(t),b=f.win(),key=mirrorSinglePaidKey(b.mirrorReward!);if(damage==='missing')f.db.run('DELETE FROM global_kv WHERE k=?',key);else f.repo.setGlobal(damage==='orphan'?key+'0':key,'bad');const before=f.sql();assert.throws(()=>f.state());f.p.set('kfLolMirror',structuredClone(f.p.read('kfLolMirror')));assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);f.cold(true);assert.throws(()=>f.state());assert.equal(f.tokens(),6);assert.deepEqual(f.sql(),before);
});
test('removing the paid battle from actual SQL leaves an orphan receipt, not a new opportunity to receive it again',t=>{
 const f=fixture(t);f.start();const reserved=structuredClone(f.p.read<any>('kfLolMirror'));f.advance();f.settle();f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='kfLolMirror'",JSON.stringify(reserved),f.p.rid);f.cold(true);const before=f.sql();assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.equal(f.tokens(),6);
});
test('legacy prepared and completed WIP fights without reward promises stay reward-free, with no retroactive payment',t=>{
 const f=fixture(t);f.start();const s=structuredClone(f.p.read<any>('kfLolMirror')),p=s.events[event.id].competition.match.prepared;delete p.mirrorReward;delete p.records[0].mirrorReward;const {digest,...payload}=p;p.digest=duanCombatDigest(payload);f.db.run('DELETE FROM global_kv WHERE k=?',mirrorSingleReservedKey(p.mirrorReward??{zone:1,owner:f.p.rid,event,nonce:p.nonce}));f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='kfLolMirror'",JSON.stringify(s),f.p.rid);f.cold(true);f.advance();const b=f.settle()!;assert.equal(b.mirrorReward,undefined);assert.equal(f.tokens(),0);assert.deepEqual(mirrorPendingResult(f.ctx)!.award,[]);assert.equal(f.paid().length,0);const before=f.sql();f.cold(true);replayMirrorRecord(f.ctx,b.recordIds[0],true);assert.deepEqual(f.sql(),before);
});

test('a cold edited reward pool cannot become a different promise even when its duplicate and local digest were recomputed',t=>{
 const f=fixture(t);f.start();const s=structuredClone(f.p.read<any>('kfLolMirror')),p=s.events[event.id].competition.match.prepared;p.mirrorReward.pool[1].num=600;p.records[0].mirrorReward=structuredClone(p.mirrorReward);const {digest,...payload}=p;p.digest=duanCombatDigest(payload);f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='kfLolMirror'",JSON.stringify(s),f.p.rid);f.cold(true);f.advance();const before=f.sql();assert.throws(()=>f.settle());assert.deepEqual(f.sql(),before);assert.equal(f.tokens(),0);
});

test('partial reservation-seal write rolls back the chance and can be retried without changing the reward',t=>{
 const f=fixture(t),before=f.sql(),set=f.repo.setGlobal.bind(f.repo);f.repo.setGlobal=(...args)=>{set(...args);throw Error('partial-seal');};assert.throws(()=>f.start());assert.deepEqual(f.sql(),before);f.repo.setGlobal=set;f.start();f.advance();f.settle();assert.equal(f.tokens(),6);
});
for(const bad of ['missing','changed'])test('cold '+bad+' reservation seal refuses settlement and freshRepo background saves',t=>{
 const f=fixture(t);f.start();const p=f.state().match!.prepared,key=mirrorSingleReservedKey(p.mirrorReward!);if(bad==='missing')f.db.run('DELETE FROM global_kv WHERE k=?',key);else f.repo.setGlobal(key,'bad');f.cold(true);f.advance();const before=f.sql();assert.throws(()=>f.settle());f.p.set('kfLolMirror',structuredClone(f.p.read('kfLolMirror')));assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);assert.equal(f.tokens(),0);
});
test('new config applies only to the next reservation, while a sealed pending fight keeps its prior exact reward',t=>{
 const f=fixture(t);f.start();f.data.record<any>('act_kfdan_data','1',15)!.val='[{8001001,1,40},{8001001,1,60},{8001001,1,100}]';f.advance();const b=f.settle()!;assert.equal(f.tokens(),6);replayMirrorRecord(f.ctx,b.recordIds[0]);f.win();assert.equal(f.tokens(),66);
});
test('expired reserved fight pays its frozen reward after source hero removal and does not repay on a fresh cold history read',t=>{
 const f=fixture(t);f.start();f.p.commitMutation(()=>f.p.set('hero',{heroes:[],next_id:2,max_num:100,buy_count:0}));f.clock(event.end);const b=f.settle()!;assert.equal(f.tokens(),6);assert.equal(b.time,start+3600);const before=f.sql();f.cold(true);replayMirrorRecord(f.ctx,b.recordIds[0],true);assert.equal(f.settle(),undefined);assert.deepEqual(f.sql(),before);assert.equal(f.tokens(),6);
});
