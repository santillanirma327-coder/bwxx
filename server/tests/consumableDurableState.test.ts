import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {BagModule} from '../src/game/modules/bag.ts';
import {addItem,countItem} from '../src/game/services/item.ts';import {getWallet} from '../src/game/services/wallet.ts';import {consumablePlan} from '../src/game/services/ordinaryConsumables.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config'),seed='0123456789abcdef'.repeat(4),MAX=0xffffffff;
for(const bid of [1100030026,2000100,2000008])for(const key of ['wallet','bag','randomGifts']){
 if(key==='randomGifts'&&bid!==2000008)continue;
 for(const raw of ['{broken','null','[]',key==='randomGifts'?JSON.stringify({version:1,seed:'bad',draws:0}):key==='wallet'?JSON.stringify({res:{'-3':-1}}):JSON.stringify({items:[],next_id:0})])for(const cold of [false,true])test('consumable '+bid+' protects '+key+' '+raw+' '+(cold?'cold':'warm')+' SQL and pending',t=>{
  const f=fixture(t,bid);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,key);if(cold)f.cold();f.p.set('unrelated',{pending:43});
  const before=snap(f);f.call();assert.deepEqual(snap(f),before);assert.deepEqual(f.packets.map(p=>p.cmd),[17099]);
 });
}
for(const bid of [2000070,2000083,2000084])test('real random resource '+bid+' cannot exceed its uint32 wallet and retry keeps same draw',t=>{
 const f=fixture(t,bid);let plan:ReturnType<typeof consumablePlan>|undefined,reward:any;
 for(let n=0;n<256;n++){f.p.set('randomGifts',{version:1,seed:n.toString(16).padStart(64,'0'),draws:0,metadata:{keep:'random'}});assert.ok(f.p.flush(true));plan=consumablePlan(f.ctx(),f.box.id,1);reward=plan.rewards.find(r=>r.label);if(reward)break;}
 assert.ok(reward?.label);const attrs:Record<string,number>={strategy:-54,artifact_soul:-53,ware_soul:-76},attr=attrs[reward.label];assert.ok(attr);
 getWallet(f.p).res[attr]=MAX-reward.num+1;f.p.markDirty('wallet');assert.ok(f.p.flush(true));f.p.set('unrelated',{pending:47});const before=snap(f);
 f.call();assert.deepEqual(snap(f),before);assert.deepEqual(f.packets.map(p=>p.cmd),[17099]);
 getWallet(f.p).res[attr]=MAX-reward.num;f.p.markDirty('wallet');f.call();assert.equal(getWallet(f.p).res[attr],MAX);assert.equal(f.p.read<any>('randomGifts').draws,plan!.random!.draws);
 assert.equal(countItem(f.p,bid),2);f.sameCold();
});
for(const raw of ['{broken','null','[]',JSON.stringify({version:1,seed,draws:-1})])for(const mode of ['flush','saveAll','mutation','repo'])test('random stream background '+mode+' preserves bad SQL '+raw,t=>{
 const f=fixture(t,2000008);f.call();assert.equal(f.p.read<any>('randomGifts').draws,1);f.p.set('randomGifts',{...f.p.read<any>('randomGifts'),draws:2});f.p.set('unrelated',{pending:53});
 const original=f.repo.loadModule(f.p.rid,'randomGifts',undefined);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,'randomGifts');const before=snap(f);
 if(mode==='flush')assert.equal(f.p.flush(true),false);if(mode==='saveAll')assert.equal(f.p.saveAll(),false);if(mode==='mutation')assert.throws(()=>f.p.commitMutation(()=>f.p.set('unrelated',{pending:54})));if(mode==='repo')assert.throws(()=>f.repo.saveModule(f.p.rid,'randomGifts',f.p.peek('randomGifts')));
 const after=snap(f);if(mode==='saveAll')after.dirty=before.dirty;assert.deepEqual(after,before);
 f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(original),f.p.rid,'randomGifts');assert.ok(f.p.flush(true));f.sameCold();
});
test('fixed gifts do not inspect or rewrite unrelated corrupt random history',t=>{const f=fixture(t,2000100);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,'randomGifts');f.call();assert.equal(countItem(f.p,2000100),2);assert.equal(f.db.get<any>('SELECT data FROM role_module WHERE rid=? AND module=?',f.p.rid,'randomGifts').data,'{broken');});
for(const bid of [1100030026,2000100,2000008])test('guarded consumable '+bid+' partial SQL preserves exact retry and full metadata',t=>{
 const f=fixture(t,bid);f.p.set('unrelated',{pending:59});const save=f.repo.saveModule.bind(f.repo);let n=0;f.repo.saveModule=(...args)=>{save(...args);if(++n===2)throw Error('consumable-partial-sql');};
 const before=snap(f);f.call();assert.ok(n>=2);assert.deepEqual(snap(f),before);assert.deepEqual(f.packets.map(p=>p.cmd),[17099]);f.repo.saveModule=save;f.call();assert.equal(countItem(f.p,bid),2);f.sameCold();
 assert.deepEqual(f.p.read<any>('wallet').metadata,{keep:'wallet'});assert.deepEqual(f.p.read<any>('bag').metadata,{keep:'bag'});if(bid===2000008)assert.deepEqual(f.p.read<any>('randomGifts').metadata,{keep:'random'});
});
for(const bad of [null,[],{version:1,seed:'bad',draws:0},{version:1,seed,draws:-1}])for(const cold of [false,true])test('random pending '+JSON.stringify(bad)+' is refused with '+(cold?'cold':'warm')+' economy cache',t=>{
 const f=fixture(t,2000008);if(cold)f.cold();f.p.set('randomGifts',bad);f.p.set('unrelated',{pending:61});const before=snap(f);f.call();assert.deepEqual(snap(f),before);assert.deepEqual(f.packets.map(p=>p.cmd),[17099]);
});
for(const raw of ['{broken','null','[]',JSON.stringify({version:1,seed,draws:-1})])test('first refused random use installs guard before later saveAll '+raw,t=>{
 const f=fixture(t,2000008),original=f.repo.loadModule(f.p.rid,'randomGifts',undefined);f.p.set('randomGifts',{...original!,draws:7});f.p.set('unrelated',{pending:67});f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,'randomGifts');const before=snap(f);
 f.call();assert.deepEqual(snap(f),before);assert.equal(f.p.saveAll(),false);const after=snap(f);after.dirty=before.dirty;assert.deepEqual(after,before);
 f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(original),f.p.rid,'randomGifts');assert.ok(f.p.flush(true));assert.equal(f.repo.loadModule<any>(f.p.rid,'randomGifts',undefined).draws,7);f.sameCold();
});
function snap(f:ReturnType<typeof fixture>){return{sql:f.db.all('SELECT * FROM role_module ORDER BY module'),roles:f.db.all('SELECT * FROM role'),row:structuredClone(f.p.row),dirty:f.p.dirtyCount,cache:structuredClone(['wallet','bag','randomGifts','unrelated'].map(k=>[k,f.p.peek(k)]))};}
function fixture(t:TestContext,bid:number){const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'consumable-state',zoneId:1});let p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'礼包边界',lev:150,career:0,sex:1,realm:1,gold:0}));const box=addItem(p,bid,3);p.read<any>('bag').metadata={keep:'bag'};p.set('wallet',{res:{},metadata:{keep:'wallet'}});p.set('randomGifts',{version:1,seed,draws:0,metadata:{keep:'random'}});assert.ok(p.flush(true));
 const packets:{cmd:number;payload:any}[]=[],handlers=new Map<number,Function>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1793660800,log:{error(){},debug(){},info(){}}},session:any={player:p,world,send:(cmd:number,payload:any)=>packets.push({cmd,payload:structuredClone(payload)})};new BagModule().register({on:(c,h)=>handlers.set(c,h)});
 const ctx=()=>({cmd:17008,data:{id:box.id,quantity:1},world,session});return{db,repo,get p(){return p;},box,packets,ctx,call(){packets.length=0;handlers.get(17008)!(ctx());},cold(){p=new Player(repo,repo.getRole(p.rid)!);session.player=p;},sameCold(){const cold=new Player(repo,repo.getRole(p.rid)!);for(const k of ['wallet','bag','randomGifts','unrelated'])assert.deepEqual(cold.read(k),p.peek(k));}};
}
