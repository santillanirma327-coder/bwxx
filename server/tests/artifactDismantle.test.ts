import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ArtifactModule,getArtifactSave,artifactCountOf,artifactWarehouseItems} from '../src/game/modules/artifact.ts';
import {getBag,countItem} from '../src/game/services/item.ts';
import {getByLabel,getWallet} from '../src/game/services/wallet.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {labelToAttr} from '../src/game/services/attrs.ts';

const ID=13020010,SPARE=500000000+ID;
function fixture(t:TestContext){
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());
  const account=repo.findOrCreateAccount({account:'artifact-dismantle',zoneId:1}),p=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'神器分解',lev:220,career:0,sex:1,realm:0,gold:0}));
  p.set('artifact',{owned:{[ID]:3},equips:{},progress:{[ID]:{lev:8,star:2}},handbook:{1:true},metadata:{keep:1}});
  p.set('bag',{items:[{id:1000,base_id:ID,num:3,bind:1}],next_id:1001});p.set('wallet',{res:{'-3':600}});assert.ok(p.flush(true));
  const packets:any[]=[],handlers=new Map<number,any>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1794370000,log:{info(){},warn(){},error(){}},getOnline(){}};
  new ArtifactModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const state=()=>structuredClone({row:p.row,modules:db.all('SELECT * FROM role_module ORDER BY module'),dirty:p.dirtyCount,artifact:p.peek('artifact'),bag:p.peek('bag'),wallet:p.peek('wallet'),proof:p.peek('proof')});
  const cold=()=>new Player(new Repo(db),repo.getRole(p.rid)!);
  const call=(list:any=[{id:ID}])=>{packets.length=0;const handler=handlers.get(31305);assert.ok(handler,'Original S31305 must have a real handler');handler({cmd:31305,data:{list},world,session:{player:p,world,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})}});return packets.findLast(v=>v.cmd===31305)?.data;};
  return{db,repo,data,p,packets,world,state,cold,call};
}
test('native primary dismantle returns original star-multiplied iron and all training, no gold fee or fragments',t=>{
  const f=fixture(t);assert.equal(f.call().res,1);const cold=f.cold();assert.equal(artifactCountOf(cold,ID),2);assert.equal(countItem(cold,ID),2);
  assert.equal(getByLabel(cold,'ancient_iron'),480);assert.equal(getByLabel(cold,'knife_stone'),5600);assert.equal(countItem(cold,1000260),30);assert.equal(countItem(cold,14020010),0);assert.equal(getByLabel(cold,'gold'),600);
  assert.deepEqual(getArtifactSave(cold).progress,{});assert.deepEqual(getArtifactSave(cold).handbook,{1:true});assert.deepEqual((cold.read<any>('artifact')).metadata,{keep:1});
  const update=f.packets.findIndex(v=>v.cmd===17000&&v.data.storagetype===4),reply=f.packets.findIndex(v=>v.cmd===31305);assert.ok(update>=0&&update<reply);
  assert.equal(f.packets[update].data.items.find((i:any)=>i.id===ID).exattr.find((a:any)=>a.type===6).value,0);
});
test('native spare identity consumes one untrained copy while preserving equipped primary progress',t=>{
  const f=fixture(t);getArtifactSave(f.p).equips={1:{id:ID,help_id:0,lev:8,star:2}};f.p.markDirty('artifact');assert.ok(f.p.flush(true));
  assert.equal(f.call([{id:SPARE}]).res,1);const cold=f.cold();assert.equal(artifactCountOf(cold,ID),2);assert.equal(getByLabel(cold,'ancient_iron'),120);assert.equal(getByLabel(cold,'knife_stone'),0);assert.equal(countItem(cold,1000260),0);
  assert.deepEqual(getArtifactSave(cold).equips,{1:{id:ID,help_id:0,lev:8,star:2}});assert.deepEqual(getArtifactSave(cold).progress,{[ID]:{lev:8,star:2}});
});
test('primary and spare selection settles one trained plus one plain copy and never counts mirrored inventory twice',t=>{
  const f=fixture(t);assert.equal(f.call([{id:ID},{id:SPARE}]).res,1);assert.equal(artifactCountOf(f.cold(),ID),1);assert.equal(getByLabel(f.cold(),'ancient_iron'),600);assert.equal(getByLabel(f.cold(),'knife_stone'),5600);assert.equal(countItem(f.cold(),1000260),30);
  assert.equal(f.call([{id:SPARE}]).res,0);assert.equal(f.call().res,1);assert.equal(artifactCountOf(f.cold(),ID),0);const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);
});
for(const store of ['bag-only','owned-only'])test(`dismantle supports ${store} legacy inventory without granting a mirrored copy`,t=>{
  const f=fixture(t);if(store==='bag-only')getArtifactSave(f.p).owned={};else getBag(f.p).items=[];
  f.p.markDirty(store==='bag-only'?'artifact':'bag');assert.ok(f.p.flush(true));assert.equal(f.call().res,1);assert.equal(artifactCountOf(f.cold(),ID),2);assert.equal(countItem(f.cold(),ID),2);
});
for(const reference of ['equipped','help'])test(`selected ${reference} primary is protected even when spare copies exist`,t=>{
  const f=fixture(t);getArtifactSave(f.p).equips=reference==='equipped'?{1:{id:ID,help_id:0}}:{1:{id:13040010,help_id:ID}};f.p.markDirty('artifact');assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
for(const list of [null,{},[],[{id:0}],[{id:-1}],[{id:ID+.5}],[{id:String(ID)}],[{id:999999}],[{id:ID},{id:ID}],[{id:ID},{id:999999}],Array.from({length:9},(_,i)=>({id:ID+i}))])test(`malformed/partial/native-limit request ${JSON.stringify(list)} cannot consume any selected artifact`,t=>{
  const f=fixture(t),before=f.state();assert.equal(f.call(list).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
for(const key of ['artifact','bag','wallet'])for(const source of ['sql','pending'])test(`dismantle refuses corrupt ${source}/${key} without replacing real evidence`,t=>{
  const f=fixture(t);if(source==='sql')f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,key);else f.p.set(key,null);
  f.p.set('proof',{keep:2});const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
for(const at of [1,2,3])test(`partial SQL write ${at} rolls back the entire dismantle and successful retry commits once`,t=>{
  const f=fixture(t);f.p.set('proof',{keep:3});const before=f.state(),save=f.repo.saveModule.bind(f.repo);let writes=0;
  f.repo.saveModule=(...args)=>{save(...args);if(++writes===at)throw Error('dismantle-save');};assert.equal(f.call().res,0);assert.equal(writes,at);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
  f.repo.saveModule=save;assert.equal(f.call().res,1);assert.equal(artifactCountOf(f.cold(),ID),2);assert.equal(getByLabel(f.cold(),'ancient_iron'),480);assert.deepEqual(f.repo.loadModule(f.p.rid,'proof',null),{keep:3});
});
test('descriptor and signed material boundaries reject whole batch before losing inventory',t=>{
  const f=fixture(t);getWallet(f.p).res['-75']=0; // unrelated resource remains unchanged
  const iron=f.data.record<any>('god_animal_data','1',ID).soul_score[0];iron.num=0x100000000;
  const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);
  iron.num=120;getBag(f.p).items.push({id:1001,base_id:1000260,num:0x7fffffff-29,bind:1});getBag(f.p).next_id=1002;f.p.markDirty('bag');assert.ok(f.p.flush(true));
  const upper=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),upper);getBag(f.p).items[1].num--;f.p.markDirty('bag');assert.equal(f.call().res,1);assert.equal(countItem(f.cold(),1000260),0x7fffffff);
});
test('actual uint32 iron balance refuses overflow and accepts the exact limit',t=>{
  const f=fixture(t),attr=labelToAttr('ancient_iron')!;getWallet(f.p).res[attr]=0xffffffff-479;f.p.markDirty('wallet');assert.ok(f.p.flush(true));
  const before=f.state();assert.equal(f.call().res,0);assert.deepEqual(f.state(),before);
  getWallet(f.p).res[attr]--;f.p.markDirty('wallet');assert.equal(f.call().res,1);assert.equal(getByLabel(f.cold(),'ancient_iron'),0xffffffff);
});
test('transformed orange dismantle returns exact original transformation and cumulative training materials',t=>{
  const f=fixture(t),id=13040010,s=getArtifactSave(f.p);s.owned={[id]:1};s.progress={[id]:{lev:8,star:3,change_lev:1}};getBag(f.p).items=[];f.p.markDirty('artifact');f.p.markDirty('bag');assert.ok(f.p.flush(true));
  const cfg=f.data.sheet<any>('god_animal_data','4')[403];assert.equal(f.call([{id}]).res,1);const cold=f.cold();assert.equal(artifactCountOf(cold,id),0);
  assert.equal(getByLabel(cold,'ancient_iron'),9600*cfg.num);assert.equal(getByLabel(cold,'knife_stone'),14000);assert.equal(countItem(cold,13040080),2);assert.equal(countItem(cold,1000260),cfg.return[0].num);assert.equal(getByLabel(cold,'gold'),600);
});
test('the original eight-selection limit supports one atomic mixed-color batch',t=>{
  const f=fixture(t),ids=Object.keys(f.data.sheet('god_animal_data','1')).map(Number).slice(0,8),s=getArtifactSave(f.p);s.owned=Object.fromEntries(ids.map(id=>[id,1]));s.progress={};getBag(f.p).items=[];f.p.markDirty('artifact');f.p.markDirty('bag');assert.ok(f.p.flush(true));
  assert.equal(f.call(ids.map(id=>({id}))).res,1);assert.deepEqual(artifactWarehouseItems(f.cold()),[]);assert.equal(getByLabel(f.cold(),'ancient_iron'),ids.reduce((sum,id)=>sum+f.data.record<any>('god_animal_data','1',id).soul_score[0].num,0));
});
for(const broken of ['soul-empty','level-missing','level-return','star-missing','star-copies','transform-missing'])test(`incomplete original refund configuration ${broken} rejects without partial recycling`,t=>{
  const f=fixture(t),table=f.data.table<any>('god_animal_data');
  if(broken==='soul-empty')table['1'][ID].soul_score={};if(broken==='level-missing')delete table['3']['2008'];if(broken==='level-return')table['3']['2008'].return={0:{type:'gain',label:'unknown',num:5}};
  if(broken==='star-missing')delete table['4']['202'];if(broken==='star-copies')table['4']['202'].num=-1;
  if(broken==='transform-missing'){const s=getArtifactSave(f.p);s.owned={13040010:1};s.progress={13040010:{lev:8,star:3,change_lev:1}};f.p.markDirty('artifact');assert.ok(f.p.flush(true));delete table['9']['1'];}
  const before=f.state();assert.equal(f.call([{id:broken==='transform-missing'?13040010:ID}]).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);
});
test('all configured base artifacts use their original soul_score with no invented rate',t=>{
  const f=fixture(t),rows=f.data.sheet<any>('god_animal_data','1'),save=getArtifactSave(f.p);save.owned=Object.fromEntries(Object.keys(rows).map(id=>[id,1]));save.progress={};getBag(f.p).items=[];f.p.markDirty('artifact');f.p.markDirty('bag');assert.ok(f.p.flush(true));
  let expected=0;for(const id of Object.keys(rows).map(Number)){expected+=Number(rows[id].soul_score[0].num);assert.equal(f.call([{id}]).res,1);assert.equal(artifactCountOf(f.cold(),id),0);assert.equal(getByLabel(f.cold(),'ancient_iron'),expected);}
  assert.deepEqual(artifactWarehouseItems(f.cold()),[]);
});
