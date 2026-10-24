import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { NewHeroRecruitModule } from '../src/game/modules/activity/newHeroRecruit.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { ActivityCommonModule,getActivitySave } from '../src/game/modules/activity/common.ts';
import {newHeroRecruitTerm,newHeroRecruitSave,newHeroRecruitRoll,newHeroRecruitState,newHeroRecruitPool} from '../src/game/services/newHeroRecruit.ts';
import {getHeroes} from '../src/game/modules/hero.ts';
import { addByLabel,getWallet,getByLabel } from '../src/game/services/wallet.ts';
import { addItem,countItem,getBag } from '../src/game/services/item.ts';
import { encode,ByteWriter } from '../src/net/codec.ts';
const schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config'),world=new World({...WORLD_DEPS(data),repo} as any);
 world.deps.config.openTime=0;let now=Date.parse('2026-10-23T12:00:00+08:00')/1000;world.now=()=>now;
 const a=repo.findOrCreateAccount({account:'pavilion-test',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Pavilion',lev:200,career:0,sex:1,realm:0,gold:0}));
 const packets:any[]=[],handlers=new Map<number,any>(),session:any={player:p,world,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};
 world.onlineByRid.set(p.rid,session);
 for(const m of [new NewHeroRecruitModule(),new ActivityCommonModule(),new DrawStatisticsModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 addByLabel(p,'gold',10000);getBag(p);newHeroRecruitSave(p);getActivitySave(p);p.flush(true);
 const call=(cmd:number,args={})=>{
  packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});
  for(const r of packets)if(schemas[r.cmd])encode(schemas[r.cmd],r.data,new ByteWriter(),{fillDefaults:false});
  return packets.findLast(r=>r.cmd===cmd)?.data;
 };
 const state=(v=p)=>structuredClone({wallet:getWallet(v),bag:getBag(v),save:newHeroRecruitSave(v),heroes:getHeroes(v),activity:getActivitySave(v)});
 return{db,repo,data,world,p,call,packets,state,at:(iso:string)=>now=Date.parse(iso)/1000,
  reload:()=>state(new Player(repo,repo.getRole(p.rid)!))};
}
function random<T>(values:number[],action:()=>T):T{
 const old=Math.random;let n=0;Math.random=()=>values[n++%values.length];
 try{return action();}finally{Math.random=old;}
}
test('current2801 fragment page exposes matching real model, schedule and strict schemas',()=>{
 const f=fixture();try{
  const t=newHeroRecruitTerm(f.world)!;assert.equal(t.id,1052005);assert.equal(t.activityId,2801);assert.equal(t.config.hero_id,105150);assert.equal(t.entrance,1);
  assert.equal(f.call(19078).status,1);assert.equal(f.call(19078).stage_list.length,5);
  f.call(19002);assert.equal(f.packets.find(r=>r.cmd===19002).data.activity_list.find((r:any)=>r.activity_id===2801).status,1);
  f.p.row.lev=29;assert.equal(f.call(19079,{times:1}).res,0);f.p.row.lev=200;
  f.world.deps.config.openTime=1;assert.equal(newHeroRecruitTerm(f.world),undefined);
  const term=f.data.records<any>('activity_data','2').find(r=>r.id===1052005);f.at(new Date((term.start_time+3600)*1000).toISOString());
  assert.equal(newHeroRecruitTerm(f.world)!.local,false);
 }finally{f.db.close();}
});
test('free draw follows real item quantity, adds experience, no complete hero or token/gold debit even when hero bag full',()=>{
 const f=fixture();try{
  getHeroes(f.p).max_num=0;addItem(f.p,1000290,10);const before=getByLabel(f.p,'hero_exp');
  const r=random([0,0],()=>f.call(19079,{times:1}));assert.equal(r.res,1);assert.deepEqual(r.hero_list,[]);
  assert.equal(countItem(f.p,2000086),1);assert.equal(getByLabel(f.p,'hero_exp')-before,5000);assert.equal(getHeroes(f.p).heroes.length,0);
  assert.equal(countItem(f.p,1000290),10);assert.equal(getByLabel(f.p,'gold'),10000);assert.equal(r.gold_times,0);assert.equal(r.left_free_times,0);
  assert.deepEqual(f.reload(),f.state());assert.ok(f.packets.findIndex(p=>p.cmd===17000)<f.packets.findIndex(p=>p.cmd===19079));
 }finally{f.db.close();}
});
test('tokens take priority, exact250/2500 gold fallback, item rewards and consumption ledger persist',()=>{
 const f=fixture();try{
  addItem(f.p,1000290,11);random([0,0],()=>f.call(19079,{times:1}));
  assert.equal(f.call(19079,{times:1}).res,1);assert.equal(countItem(f.p,1000290),10);
  assert.equal(f.call(19079,{times:10}).res,1);assert.equal(countItem(f.p,1000290),0);
  assert.equal(f.call(19079,{times:1}).res,1);assert.equal(getByLabel(f.p,'gold'),9750);
  assert.equal(f.call(19079,{times:10}).res,1);assert.equal(getByLabel(f.p,'gold'),7250);
  assert.equal(f.call(19078).gold_times,11);assert.equal(newHeroRecruitSave(f.p).total,23);assert.equal(getActivitySave(f.p).consume!.total,2750);
  assert.equal(getHeroes(f.p).heroes.length,0);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('ordinary UP fragments do not reset guarantee, actual100th grants50fragments and resets for each native template',()=>{
 const f=fixture();try{
  for(let week=0;week<5;week++){
   f.at(new Date((Date.parse('2026-10-23T12:00:00+08:00')+week*7*86400000)).toISOString());
   const t=newHeroRecruitTerm(f.world)!,pool=newHeroRecruitPool(f.world,t),s=newHeroRecruitState(f.p,t);
   assert.equal(Number(f.data.record<any>('hero_data','heroBase',t.config.hero_id)?.realm)<=4,true);
   const sum=pool.groups.reduce((n,r)=>n+Number(r.weight),0),before=pool.groups.slice(0,pool.groups.findIndex(g=>g.type===2)).reduce((n,r)=>n+Number(r.weight),0);
   s.sinceUp=98;const ordinary=random([(before+1)/sum,0],()=>newHeroRecruitRoll(f.world,t,s));
   assert.equal(ordinary.base_id,t.config.hero_id);assert.equal(ordinary.up,false);assert.ok(ordinary.num<50);assert.equal(s.sinceUp,99);
   const up=random([0,0],()=>newHeroRecruitRoll(f.world,t,s));assert.equal(up.base_id,t.config.hero_id);assert.equal(up.num,50);assert.equal(up.up,true);assert.equal(s.sinceUp,0);
  }
 }finally{f.db.close();}
});
test('actual hundredth fragments and type8 statistics survive relogin without a full hero',()=>{
 const f=fixture();try{
  const s=newHeroRecruitState(f.p,newHeroRecruitTerm(f.world)!);s.total=99;s.sinceUp=99;f.p.set('newHeroRecruit',s);
  const r=f.call(19079,{times:1});assert.equal(r.res,1);assert.equal(r.cur_stage,100);assert.equal(r.left_up_times,100);
  assert.equal(countItem(f.p,105150),50);assert.equal(getHeroes(f.p).heroes.length,0);
  assert.deepEqual(f.call(12390).stat_list.find((r:any)=>r.type===8),{type:8,today_num:1,max:1000});assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('cumulative stages enforce threshold and duplicates and push bag before native refresh',()=>{
 const f=fixture();try{
  assert.equal(f.call(19079,{times:10}).res,1);assert.equal(f.call(19080,{stage:30}).res,0);
  assert.equal(f.call(19080,{stage:10}).res,1);assert.equal(countItem(f.p,1000290),2);
  assert.ok(f.packets.findIndex(p=>p.cmd===17000)<f.packets.findIndex(p=>p.cmd===19080));
  const before=f.state();assert.equal(f.call(19080,{stage:10}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);
 }finally{f.db.close();}
});
for(const cmd of [19079,19080])test('new hero '+cmd+' partial persistence failure rolls back fees,fragments,rewards and counters then retry',()=>{
 const f=fixture();try{
  f.call(19079,{times:10});const before=f.state(),write=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{write(...args);throw Error('injected new hero failure');};
  assert.equal(f.call(cmd,cmd===19079?{times:10}:{stage:10}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);
  assert.ok(!f.packets.some(p=>[17000,20000,17021,12391].includes(p.cmd)));
  f.repo.saveModule=write;assert.equal(f.call(cmd,cmd===19079?{times:10}:{stage:10}).res,1);
 }finally{f.db.close();}
});
test('malformed and unaffordable requests leave full state unchanged',()=>{
 const f=fixture();try{
  const before=f.state();for(const times of [0,2,-1,1.5,11,256]){assert.equal(f.call(19079,{times}).res,0);assert.deepEqual(f.state(),before);}
  f.call(19079,{times:1});addByLabel(f.p,'gold',-10000);f.p.flush(true);const empty=f.state();
  assert.equal(f.call(19079,{times:10}).res,0);assert.deepEqual(f.state(),empty);assert.deepEqual(f.reload(),empty);
 }finally{f.db.close();}
});
test('gold daily20 rejects whole batch while tokens and free draw do not consume its quota',()=>{
 const f=fixture();try{
  f.call(19079,{times:1});assert.equal(f.call(19079,{times:10}).res,1);assert.equal(f.call(19079,{times:10}).res,1);
  const before=f.state();assert.equal(f.call(19079,{times:1}).res,0);assert.deepEqual(f.state(),before);
  addItem(f.p,1000290,10);assert.equal(f.call(19079,{times:10}).res,1);assert.equal(f.call(19078).gold_times,20);
  f.at('2026-10-24T00:00:00+08:00');assert.equal(f.call(19078).gold_times,0);assert.equal(f.call(19078).left_free_times,0);
  assert.equal(f.call(19079,{times:10}).res,1);f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(19078).gold_times,10);
  assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('daily limit,cooldown and weekly cycle advance without clock rollback reuse',()=>{
 const f=fixture();try{
  const s=newHeroRecruitState(f.p,newHeroRecruitTerm(f.world)!);s.dailyDay='2026-10-23';s.dailyUsed=999;f.p.set('newHeroRecruit',s);
  f.call(19079,{times:1});assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===8).today_num,1000);
  const before=f.state();assert.equal(f.call(19079,{times:1}).res,0);assert.deepEqual(f.state(),before);
  f.at('2026-10-24T12:00:00+08:00');assert.equal(f.call(19078).left_free_times,1);assert.equal(f.call(19079,{times:1}).res,1);
  f.at('2026-10-26T12:00:00+08:00');assert.equal(f.call(19078).cur_stage,0);assert.equal(f.call(19079,{times:1}).res,1);
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(19078).status,2);assert.equal(f.call(19079,{times:1}).res,0);assert.equal(f.call(19080,{stage:10}).res,0);
 }finally{f.db.close();}
});
