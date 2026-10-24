import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { ArtifactPavilionModule } from '../src/game/modules/activity/artifactPavilion.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { ActivityCommonModule,getActivitySave } from '../src/game/modules/activity/common.ts';
import { pavilionTerm,pavilionSave,pavilionRoll,pavilionState } from '../src/game/services/artifactPavilion.ts';
import { addByLabel,getWallet,getByLabel } from '../src/game/services/wallet.ts';
import { addItem,countItem,getBag } from '../src/game/services/item.ts';
import { artifactCountOf } from '../src/game/modules/artifact.ts';
import { encode,ByteWriter } from '../src/net/codec.ts';
const schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),world=new World({...WORLD_DEPS(data),repo} as any);
 world.deps.config.openTime=0;let now=Date.parse('2026-10-23T12:00:00+08:00')/1000;world.now=()=>now;
 const a=repo.findOrCreateAccount({account:'pavilion-test',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Pavilion',lev:200,career:0,sex:1,realm:0,gold:0}));
 const packets:any[]=[],handlers=new Map<number,any>(),session:any={player:p,world,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};
 world.onlineByRid.set(p.rid,session);
 for(const m of [new ArtifactPavilionModule(),new ActivityCommonModule(),new DrawStatisticsModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 addByLabel(p,'gold',10000);getBag(p);pavilionSave(p);getActivitySave(p);p.flush(true);
 const call=(cmd:number,args={})=>{
  packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});
  for(const r of packets)if(schemas[r.cmd])encode(schemas[r.cmd],r.data,new ByteWriter(),{fillDefaults:false});
  return packets.findLast(r=>r.cmd===cmd)?.data;
 };
 const state=(v=p)=>structuredClone({wallet:getWallet(v),bag:getBag(v),save:pavilionSave(v),activity:getActivitySave(v)});
 return{db,repo,data,world,p,call,packets,state,at:(iso:string)=>now=Date.parse(iso)/1000,
  reload:()=>state(new Player(repo,repo.getRole(p.rid)!))};
}
function random<T>(values:number[],action:()=>T):T{
 const old=Math.random;let n=0;Math.random=()=>values[n++%values.length];
 try{return action();}finally{Math.random=old;}
}
test('pavilion exposes matching type25 templates and an immutable local weekly directory, with strict level/original schedule gates',()=>{
 const f=fixture();try{
  const term=pavilionTerm(f.world)!;assert.equal(term.local,true);assert.equal(term.id,1036004);assert.equal(term.start,Date.parse('2026-10-19T00:00:00+08:00')/1000);
  f.call(19002);const row=f.packets.find(r=>r.cmd===19002).data.activity_list.find((r:any)=>r.activity_id===term.activityId);
  assert.equal(row.status,1);assert.equal(row.start_time,term.start);assert.equal(row.entrance,1);
  f.at('2026-10-25T23:59:59+08:00');assert.deepEqual(pavilionTerm(f.world),term);
  assert.equal(f.call(19071,{activity_id:term.activityId}).stage_list.length,5);
  f.p.row.lev=79;assert.equal(f.call(19071,{activity_id:term.activityId}).status,2);assert.equal(f.call(19072,{times:1}).res,0);
  f.world.deps.config.openTime=1;assert.equal(pavilionTerm(f.world),undefined);
  f.at('2020-03-13T12:00:00+08:00');assert.equal(pavilionTerm(f.world)!.local,false);
 }finally{f.db.close();}
});
test('pavilion free single grants exact weighted pool plus configured bonus without spending tokens or gold and preserves reload',()=>{
 const f=fixture();try{
  addItem(f.p,1000270,20);const gold=getByLabel(f.p,'gold'),stone=getByLabel(f.p,'knife_stone');
  const r=random([0,0],()=>f.call(19072,{times:1}));assert.equal(r.res,1);assert.equal(r.times,1);assert.equal(r.left_free_times,0);assert.equal(r.cur_stage,1);
  assert.equal(r.next_free_time,f.world.now()+86400);assert.equal(countItem(f.p,1000270),20);assert.equal(getByLabel(f.p,'gold'),gold);
  assert.ok(f.packets.find(p=>p.cmd===17021&&p.data.notice_type===11));assert.deepEqual(f.reload(),f.state());
  assert.equal(getByLabel(f.p,'knife_stone')-stone,25000);
  assert.deepEqual(f.packets.find(p=>p.cmd===12391).data.stat_list,[{type:11,today_num:1,max:1000}]);
 }finally{f.db.close();}
});
test('pavilion actual item single and ten draws precede exact 220/2000 gold fallback and count gold consumption',()=>{
 const f=fixture();try{
  addItem(f.p,1000270,11);assert.equal(f.call(19072,{times:1}).res,1);
  assert.equal(f.call(19072,{times:1}).res,1);assert.equal(countItem(f.p,1000270),10);assert.equal(getByLabel(f.p,'gold'),10000);
  assert.equal(f.call(19072,{times:10}).res,1);assert.equal(countItem(f.p,1000270),0);
  assert.equal(f.call(19072,{times:1}).res,1);assert.equal(getByLabel(f.p,'gold'),9780);
  assert.equal(f.call(19072,{times:10}).res,1);assert.equal(getByLabel(f.p,'gold'),7780);assert.equal(getActivitySave(f.p).consume!.total,2220);
  assert.equal(pavilionSave(f.p).total,23);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('pavilion hundredth draw grants exactly the designated whole ancient artifact and resets pity independently of fragments',()=>{
 const f=fixture();try{
  const term=pavilionTerm(f.world)!,save=pavilionState(f.p,term);
  save.sinceAncient=98;f.p.set('artifactPavilion',save);
  assert.equal(random([0,0],()=>f.call(19072,{times:1})).left_artifact_times,1);
  addItem(f.p,1000270,1);const r=random([0,0],()=>f.call(19072,{times:1}));
  assert.equal(r.res,1);assert.deepEqual(r.item_list,[{base_id:term.config.show_item,quantity:1}]);assert.equal(r.left_artifact_times,100);
  assert.equal(artifactCountOf(f.p,term.config.show_item),1);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('pavilion group weights apply before within-group probabilities and all restored templates have valid complete reward pools',()=>{
 const f=fixture();try{
  const templates=f.data.records<any>('activity_data','2').filter(r=>r.type===25&&f.data.records<any>('activity_artifact_data','1').some(c=>c.unique_id===r.id));
  assert.equal(templates.length,6);
  for(const template of templates){
   f.at(new Date((template.start_time+3600)*1000).toISOString());const term=pavilionTerm(f.world)!;
   const save=pavilionState(f.p,term);
   const common=random([0,0],()=>pavilionRoll(f.world,term,save));assert.equal(common.base_id,63);
   const rare=random([.9999,.9999],()=>pavilionRoll(f.world,term,save));assert.equal(rare.base_id,term.config.show_item);
   save.sinceAncient=99;assert.equal(pavilionRoll(f.world,term,save).base_id,term.config.show_item);
  }
 }finally{f.db.close();}
});
test('pavilion cooldown cannot reset on rollback and new week resets progress only forwards',()=>{
 const f=fixture();try{
  f.call(19072,{times:1});const start=pavilionSave(f.p).start;
  f.at('2026-10-23T11:00:00+08:00');assert.equal(f.call(19071,{activity_id:pavilionTerm(f.world)!.activityId}).left_free_times,0);
  f.at('2026-10-24T12:00:00+08:00');assert.equal(f.call(19071,{activity_id:pavilionTerm(f.world)!.activityId}).left_free_times,1);
  f.call(19072,{times:1});f.at('2026-10-26T12:00:00+08:00');assert.equal(f.call(19072,{times:1}).res,1);
  assert.ok(pavilionSave(f.p).start>start);assert.equal(pavilionSave(f.p).total,1);
  f.at('2026-10-23T12:00:00+08:00');const before=f.state();assert.equal(f.call(19072,{times:1}).res,0);assert.deepEqual(f.state(),before);
 }finally{f.db.close();}
});
test('pavilion cumulative native five-stage rewards validate thresholds, reject repeats, and commit claim and inventory together',()=>{
 const f=fixture();try{
  f.call(19072,{times:10});assert.equal(f.call(19073,{stage:30}).res,0);
  const r=f.call(19073,{stage:10});assert.equal(r.res,1);assert.equal(r.stage_list[0].status,2);assert.equal(countItem(f.p,1000270),2);
  assert.ok(f.packets.findIndex(p=>p.cmd===17000)<f.packets.findIndex(p=>p.cmd===19073),'Updated tokens must precede native claim view refresh');
  assert.equal(f.call(19073,{stage:10}).res,0);assert.equal(countItem(f.p,1000270),2);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
for(const cmd of [19072,19073])test('pavilion '+cmd+' partial persistence failure restores all costs/rewards/cooldown/pity/claims and permits exact retry',()=>{
 const f=fixture();try{
  f.call(19072,{times:10});const before=f.state(),write=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...a)=>{write(...a);throw Error('injected pavilion write');};
  assert.equal(f.call(cmd,cmd===19072?{times:10}:{stage:10}).res,0);
  assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);assert.ok(!f.packets.some(p=>p.cmd===17021));
  f.repo.saveModule=write;assert.equal(f.call(cmd,cmd===19072?{times:10}:{stage:10}).res,1);
 }finally{f.db.close();}
});
test('pavilion rejects malformed draw/closed identity, insufficient funds and missing reward/cost configuration without side effects',()=>{
 const f=fixture();try{
  for(const times of [0,2,-1,1.5,11,256])assert.equal(f.call(19072,{times}).res,0);
  assert.equal(f.call(19071,{activity_id:999}).status,2);
  f.call(19072,{times:1});addByLabel(f.p,'gold',-10000);f.p.flush(true);
  let before=f.state();assert.equal(f.call(19072,{times:10}).res,0);assert.deepEqual(f.state(),before);
  addByLabel(f.p,'gold',10000);f.p.flush(true);before=f.state();
  const records=f.data.records.bind(f.data);let mode=0;
  f.data.records=((table:string,sheet:string)=>{
   const rows=structuredClone(records(table,sheet));
   if(table==='activity_artifact_data'&&sheet==='1'&&mode===0)for(const r of rows as any[])r.multi_gold_loss='';
   if(table==='activity_artifact_data'&&sheet==='5'&&mode===1)for(const r of rows as any[])r.number=-1;
   return rows;
  }) as any;
  assert.equal(f.call(19072,{times:10}).res,0);assert.deepEqual(f.state(),before);mode=1;
  assert.equal(f.call(19072,{times:10}).res,0);assert.deepEqual(f.state(),before);
 }finally{f.db.close();}
});
test('pavilion native shared daily counter enforces its explicit local cap and resets once at Shanghai midnight without rollback reuse',()=>{
 const f=fixture();try{
  assert.deepEqual(f.call(12390).stat_list.filter((r:any)=>r.type===11),[{type:11,today_num:0,max:1000}]);
  const save=pavilionState(f.p,pavilionTerm(f.world)!);save.dailyDay='2026-10-23';save.dailyUsed=999;f.p.set('artifactPavilion',save);
  assert.equal(f.call(19072,{times:1}).res,1);assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===11).today_num,1000);
  const before=f.state();assert.equal(f.call(19072,{times:1}).res,0);assert.deepEqual(f.state(),before);
  f.at('2026-10-24T00:00:00+08:00');assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===11).today_num,0);
  assert.equal(f.call(19072,{times:10}).res,1);assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===11).today_num,10);
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===11).today_num,10);
  f.at('2026-10-24T00:00:00+08:00');assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===11).today_num,10);
 }finally{f.db.close();}
});
