import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ArtifactModule,getArtifactSave} from '../src/game/modules/artifact.ts';
import {getBag,countItem} from '../src/game/services/item.ts';
import {getByLabel,getWallet} from '../src/game/services/wallet.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {rnd} from '../src/game/services/artifactState.ts';

function fixture(t:TestContext,paid=false){
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());
  const a=repo.findOrCreateAccount({account:'artifact-search-reward-bounds',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'搜寻奖励边界',lev:160,career:0,sex:1,realm:0,gold:0}));
  p.set('wallet',{res:{'-3':6000}});getBag(p);const s=getArtifactSave(p);if(paid)s.free_used=3;p.markDirty('artifact');assert.ok(p.flush(true));
  const handlers=new Map<number,any>(),packets:any[]=[],world:any={deps:{...WORLD_DEPS(data),repo},now:()=>Date.now()/1000,log:{info(){},error(){},warn(){}},getOnline(){},broadcast(){return 0;}};
  new ArtifactModule().register({on:(id,h)=>handlers.set(id,h)});
  const cfg=data.records<any>('search_artifact_data','1').find(r=>r.lev_min<=160&&r.lev_max>=160)!;
  const state=()=>structuredClone({rows:db.all('SELECT * FROM role_module ORDER BY module'),row:p.row,dirty:p.dirtyCount,artifact:p.peek('artifact'),bag:p.peek('bag'),wallet:p.peek('wallet'),proof:p.peek('proof')});
  const call=(times=1)=>{packets.length=0;const session:any={player:p,world,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};handlers.get(31402)({cmd:31402,data:{type:1,times},world,session});return packets.findLast(v=>v.cmd===31402)?.data;};
  const pool=(entry:any)=>{data.table<any>('search_artifact_data')['4']={1:{id:1,item_id:1000260,number:100,prob:'100%',...entry}};};
  return{db,repo,data,p,cfg,packets,state,call,pool,cold:()=>new Player(new Repo(db),repo.getRole(p.rid)!)};
}
for(const times of [1,10])test(`search ${times} stack overflow refunds quota/cursor and exact signed limit persists once`,t=>{
  const f=fixture(t);f.pool({});const gain=times*100,b=getBag(f.p);b.items.push({id:1000,base_id:1000260,num:0x7fffffff-gain+1,bind:1});b.next_id=1001;f.p.markDirty('bag');assert.ok(f.p.flush(true));f.p.set('proof',{keep:1});
  const before=f.state(),denied=f.call(times);assert.equal(denied.res,0);assert.match(denied.msg,/上限/);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
  getBag(f.p).items[0].num--;f.p.markDirty('bag');assert.equal(f.call(times).res,1);assert.equal(countItem(f.cold(),1000260),0x7fffffff);assert.equal(getArtifactSave(f.cold()).total_draws,times);
});
for(const key of ['single_gold_loss','multi_gold_loss','single_item_loss','multi_item_loss'])for(const value of [-5,0,.5,true,'',0x100000000])test(`search refuses ${key} invalid amount ${JSON.stringify(value)} without payment or quota`,t=>{
  const f=fixture(t,true),times=key.startsWith('multi')?10:1;f.cfg[key][0].num=value;getBag(f.p).items.push({id:1000,base_id:1000240,num:10,bind:1});getBag(f.p).next_id=1001;f.p.markDirty('bag');assert.ok(f.p.flush(true));
  const before=f.state();assert.equal(f.call(times).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
for(const key of ['single_award','multi_award'])for(const bad of [{},{0:{type:'gain',label:'unknown-resource',num:5}},{0:{type:'gain',label:'item',base_id:99999999,num:1}},{0:{type:'gain',label:'item',base_id:63,num:5000},1:{}},{0:{type:'gain',label:'item',base_id:63,num:0}}])test(`search ${key} cannot silently drop any promised bonus ${JSON.stringify(bad)}`,t=>{
  const f=fixture(t);f.cfg[key]=bad;const before=f.state();assert.equal(f.call(key.startsWith('multi')?10:1).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
for(const bad of [{number:-1},{number:0},{number:.5},{number:true},{number:0x80000000},{item_id:99999999},{prob:'broken'},{prob:'-1%'},{prob:'0%'}])test(`search refuses malformed pool ${JSON.stringify(bad)} rather than charging and skipping/normalizing`,t=>{
  const f=fixture(t);f.pool(bad);const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
test('an empty pool cannot consume a free draw or pay a bonus without a complete actual draw',t=>{
  const f=fixture(t);f.data.table<any>('search_artifact_data')['4']={};const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);
});
test('full bonus aliases share the actual uint32 wallet limit; experience retains safe int64 range',t=>{
  const f=fixture(t);f.pool({number:1});f.cfg.single_award={0:{type:'gain',label:'coin',num:1},1:{type:'gain',label:'item',base_id:4,num:1},2:{type:'gain',label:'exp',num:3}};
  getWallet(f.p).res['-2']=0xffffffff-1;getWallet(f.p).res['-1']=0xffffffff;f.p.markDirty('wallet');assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);
  getWallet(f.p).res['-2']--;f.p.markDirty('wallet');assert.equal(f.call().res,1);assert.equal(getByLabel(f.cold(),'coin'),0xffffffff);assert.equal(getByLabel(f.cold(),'exp'),0xffffffff+3);
});
test('new pool/bonus item IDs must fit signed native inventory identity and preserve cursor on rejection',t=>{
  const f=fixture(t);f.pool({});getBag(f.p).next_id=0x80000000;f.p.markDirty('bag');assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);
  getBag(f.p).next_id=0x7ffffffe;f.p.markDirty('bag');assert.equal(f.call().res,1);assert.ok(getBag(f.cold()).items.every(i=>i.id<=0x7fffffff));
});
for(const at of [1,2,3])test(`bounded reward partial write ${at} restores price/quota/cursor and retry delivers full reward`,t=>{
  const f=fixture(t,true);f.pool({});f.p.set('proof',{keep:4});const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===at)throw Error('search-bound-write');};
  assert.equal(f.call().res,0);assert.equal(writes,at);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);f.repo.saveModule=save;assert.equal(f.call().res,1);assert.equal(countItem(f.cold(),1000260),100);assert.equal(getByLabel(f.cold(),'gold'),5780);
});
test('original102-row ordering, weights and seeded ten-draw sequence remain exact with full50000 bonus',t=>{
  const f=fixture(t,true),rows=f.data.records<any>('search_artifact_data','4'),total=rows.reduce((n,r)=>n+parseFloat(r.prob),0),expected:any[]=[];
  assert.equal(rows.length,102);for(let seq=1;seq<=10;seq++){const roll=rnd(seq)*total;let sum=0;const entry=rows.find(r=>(sum+=parseFloat(r.prob))>=roll)!;expected.push({base_id:entry.item_id,num:entry.number});}
  assert.deepEqual(f.call(10).item_list,expected);assert.equal(getByLabel(f.cold(),'gold'),4000);assert.equal(getArtifactSave(f.cold()).buy_used,10);assert.equal(getArtifactSave(f.cold()).total_draws,10);assert.ok(getByLabel(f.cold(),'knife_stone')>=50000);
});
for(const invalid of ['extra-fee','wrong-base','wrong-label','bad-bind'])test(`full payment descriptor rejects ${invalid} instead of using its first fields`,t=>{
  const f=fixture(t,true),d=f.cfg.single_gold_loss[0];if(invalid==='extra-fee')f.cfg.single_gold_loss[1]={...d};if(invalid==='wrong-base')d.base_id=4;if(invalid==='wrong-label')d.label='unknown';if(invalid==='bad-bind')d.bind=2;
  const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);
});
test('untouched legacy high stack is preserved and safe experience overflow still rolls back the whole draw',t=>{
  const f=fixture(t);f.pool({number:1});getBag(f.p).items.push({id:1000,base_id:1000001,num:0x80000000,bind:1});getBag(f.p).next_id=1001;getWallet(f.p).res['-1']=Number.MAX_SAFE_INTEGER;f.p.markDirty('bag');f.p.markDirty('wallet');assert.ok(f.p.flush(true));
  f.cfg.single_award={0:{type:'gain',label:'exp',num:1}};const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);
  f.cfg.single_award={0:{type:'gain',label:'item',base_id:63,num:5000}};assert.equal(f.call().res,1);assert.equal(countItem(f.cold(),1000001),0x80000000);assert.equal(getByLabel(f.cold(),'exp'),Number.MAX_SAFE_INTEGER);
});
