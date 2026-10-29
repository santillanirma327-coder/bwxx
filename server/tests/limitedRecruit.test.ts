import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { LimitedRecruitModule } from '../src/game/modules/activity/limitedRecruit.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { ActivityCommonModule,getActivitySave } from '../src/game/modules/activity/common.ts';
import { limitedRecruitTerm,limitedRecruitSave,limitedRecruitRoll,limitedRecruitState } from '../src/game/services/limitedRecruit.ts';
import {getHeroes,createHero,heroCapacity} from '../src/game/modules/hero.ts';

/**
 * ★ 2026-10-29：上限口径改成「VIP 基础 + 已购买」（`heroCapacity`）后，
 * 不能再靠 `max_num = 9` 造"只剩 N 格"（基础容量最低 100）✗
 * ⇒ 用这个函数把武将**填到只剩 `free` 格**，语义不变 ✓
 */
function fillTo(p: any, free: number): void {
  const hs = getHeroes(p);
  const target = Math.max(0, heroCapacity(p) - free);
  while (hs.heroes.length < target) hs.heroes.push(createHero(101010, hs.next_id++, 1, 1));
  while (hs.heroes.length > target) hs.heroes.pop();
  p.markDirty('hero'); p.flush(true);
}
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
 for(const m of [new LimitedRecruitModule(),new ActivityCommonModule(),new DrawStatisticsModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 addByLabel(p,'gold',10000);getBag(p);limitedRecruitSave(p);getActivitySave(p);p.flush(true);
 const call=(cmd:number,args={})=>{
  packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});
  for(const r of packets)if(schemas[r.cmd])encode(schemas[r.cmd],r.data,new ByteWriter(),{fillDefaults:false});
  return packets.findLast(r=>r.cmd===cmd)?.data;
 };
 const state=(v=p)=>structuredClone({wallet:getWallet(v),bag:getBag(v),save:limitedRecruitSave(v),heroes:getHeroes(v),activity:getActivitySave(v)});
 return{db,repo,data,world,p,call,packets,state,at:(iso:string)=>now=Date.parse(iso)/1000,
  reload:()=>state(new Player(repo,repo.getRole(p.rid)!))};
}
function random<T>(values:number[],action:()=>T):T{
 const old=Math.random;let n=0;Math.random=()=>values[n++%values.length];
 try{return action();}finally{Math.random=old;}
}
test('limited recruitment exposes the actual 1103 page, matching UP models and strict original schedule',()=>{
 const f=fixture();try{
  const t=limitedRecruitTerm(f.world)!;assert.equal(t.activityId,1103);assert.equal(t.id,1022002);assert.equal(t.entrance,3);assert.equal(t.local,true);
  const r=f.call(19036,{activity_id:1103});assert.equal(r.status,1);assert.equal(r.stage_list.length,5);assert.equal(r.hero_ids.length,3);
  f.call(19002);assert.equal(f.packets.find(r=>r.cmd===19002).data.activity_list.find((r:any)=>r.activity_id===1103).status,1);
  f.p.row.lev=29;assert.equal(f.call(19037,{times:1}).res,0);
  f.world.deps.config.openTime=1;assert.equal(limitedRecruitTerm(f.world),undefined);
  f.at('2020-01-24T12:00:00+08:00');assert.equal(limitedRecruitTerm(f.world)!.local,false);
 }finally{f.db.close();}
});
test('free native single adds a complete real-star hero, exact extra experience and no token/gold spending, persisted',()=>{
 const f=fixture();try{
  addItem(f.p,1000180,10);const before=getByLabel(f.p,'hero_exp');
  const r=random([0,0],()=>f.call(19037,{times:1}));assert.equal(r.res,1);assert.equal(r.left_free_times,0);
  const hero=getHeroes(f.p).heroes[0];assert.equal(hero.base_id,r.hero_list[0].base_id);
  assert.equal(hero.star,Number(f.data.record<any>('hero_data','heroBase',hero.base_id)!.star));
  assert.equal(hero.star,3);assert.equal(countItem(f.p,hero.base_id),0);assert.equal(getByLabel(f.p,'hero_exp')-before,5000);
  assert.equal(countItem(f.p,1000180),10);assert.equal(getByLabel(f.p,'gold'),10000);assert.equal(limitedRecruitSave(f.p).total,1);
  assert.deepEqual(f.reload(),f.state());assert.ok(f.packets.findIndex(p=>p.cmd===20000)<f.packets.findIndex(p=>p.cmd===19037));
 }finally{f.db.close();}
});
test('limited ten minimum four stars, exact token then220/2000 gold fallback, 23 full heroes and consumption ledger',()=>{
 const f=fixture();try{
  addItem(f.p,1000180,11);random([0,0],()=>f.call(19037,{times:1}));
  assert.equal(f.call(19037,{times:1}).res,1);assert.equal(countItem(f.p,1000180),10);
  const begin=getHeroes(f.p).heroes.length,r=random([0,0],()=>f.call(19037,{times:10}));
  assert.equal(r.res,1);assert.equal(r.hero_list.length,10);assert.equal(countItem(f.p,1000180),0);
  const ten=getHeroes(f.p).heroes.slice(begin);assert.equal(ten.length,10);assert.ok(ten.some(h=>h.star>=4));
  assert.equal(f.call(19037,{times:1}).res,1);assert.equal(getByLabel(f.p,'gold'),9780);
  assert.equal(f.call(19037,{times:10}).res,1);assert.equal(getByLabel(f.p,'gold'),7780);
  assert.equal(getHeroes(f.p).heroes.length,23);assert.equal(getActivitySave(f.p).consume!.total,2220);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('ordinary five star does not reset UP guarantee; sixtieth gives current UP and resets, every original matching pool is valid',()=>{
 const f=fixture();try{
  const terms=f.data.records<any>('activity_data','2').filter(r=>r.type===11&&f.data.records<any>('activity_famous_call_data','1').some(c=>c.unique_id===r.id));
  assert.ok(terms.length>6);
  for(const row of terms){
   f.at(new Date((row.start_time+3600)*1000).toISOString());const t=limitedRecruitTerm(f.world)!,s=limitedRecruitState(f.p,t);
   s.sinceUp=58;const ordinary=random([.96,0],()=>limitedRecruitRoll(f.world,t,s));assert.equal(ordinary.up,false);assert.equal(ordinary.star,5);assert.equal(s.sinceUp,59);
   const up=random([0,0],()=>limitedRecruitRoll(f.world,t,s));assert.equal(up.up,true);assert.equal(up.star,5);assert.equal(s.sinceUp,0);
  }
 }finally{f.db.close();}
});
test('native sixtieth complete UP hero persists and updates native type7 counter',()=>{
 const f=fixture();try{
  const s=limitedRecruitState(f.p,limitedRecruitTerm(f.world)!);s.total=59;s.sinceUp=59;f.p.set('limitedRecruit',s);
  const r=random([0,0],()=>f.call(19037,{times:1}));assert.equal(r.res,1);assert.equal(r.left_up_times,60);assert.equal(r.cur_stage,60);
  assert.ok(f.call(19036,{activity_id:1103}).hero_ids.some((h:any)=>h.base_id===r.hero_list[0].base_id));
  assert.equal(getHeroes(f.p).heroes[0].star,5);assert.deepEqual(f.reload(),f.state());
  assert.deepEqual(f.call(12390).stat_list.find((r:any)=>r.type===7),{type:7,today_num:1,max:1000});
 }finally{f.db.close();}
});
test('limited stage claims require thresholds, reject duplicates, push tokens before refresh and persist',()=>{
 const f=fixture();try{
  f.call(19037,{times:10});assert.equal(f.call(19039,{stage:30}).res,0);
  assert.equal(f.call(19039,{stage:10}).res,1);assert.equal(countItem(f.p,1000180),2);
  assert.ok(f.packets.findIndex(p=>p.cmd===17000)<f.packets.findIndex(p=>p.cmd===19039));
  assert.equal(f.call(19039,{stage:10}).res,0);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
for(const cmd of [19037,19039])test('limited '+cmd+' partial database failure restores whole heroes, fees, rewards and all progress with exact retry',()=>{
 const f=fixture();try{
  f.call(19037,{times:10});const before=f.state(),write=f.repo.saveModule.bind(f.repo);
  f.repo.saveModule=(...args)=>{write(...args);throw Error('injected limited failure');};
  assert.equal(f.call(cmd,cmd===19037?{times:10}:{stage:10}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);
  assert.ok(!f.packets.some(p=>[17000,20000,12391].includes(p.cmd)));
  f.repo.saveModule=write;assert.equal(f.call(cmd,cmd===19037?{times:10}:{stage:10}).res,1);
 }finally{f.db.close();}
});
test('limited capacity is checked for full batch before free cooldown or costs; malformed and unaffordable requests have no effects',()=>{
 const f=fixture();try{
  for(const times of [0,2,-1,1.5,11,256])assert.equal(f.call(19037,{times}).res,0);
  fillTo(f.p,9);let before=f.state();
  assert.equal(f.call(19037,{times:10}).res,0);assert.deepEqual(f.state(),before);
  fillTo(f.p,0);before=f.state();assert.equal(f.call(19037,{times:1}).res,0);assert.deepEqual(f.state(),before);
  fillTo(f.p,10);f.call(19037,{times:1});addByLabel(f.p,'gold',-10000);f.p.flush(true);before=f.state();
  assert.equal(f.call(19037,{times:10}).res,0);assert.deepEqual(f.state(),before);
 }finally{f.db.close();}
});
test('limited free cooldown, daily cap and weekly cycle move only forward without rollback reuse',()=>{
 const f=fixture();try{
  const s=limitedRecruitState(f.p,limitedRecruitTerm(f.world)!);s.dailyDay='2026-10-23';s.dailyUsed=999;f.p.set('limitedRecruit',s);
  f.call(19037,{times:1});assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===7).today_num,1000);
  const before=f.state();assert.equal(f.call(19037,{times:1}).res,0);assert.deepEqual(f.state(),before);
  f.at('2026-10-24T00:00:00+08:00');assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===7).today_num,0);
  assert.equal(f.call(19036,{activity_id:1103}).left_free_times,0);f.call(19037,{times:10});
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===7).today_num,10);
  f.at('2026-10-24T12:00:00+08:00');assert.equal(f.call(19036,{activity_id:1103}).left_free_times,1);
  f.at('2026-10-26T12:00:00+08:00');assert.equal(f.call(19036,{activity_id:1103}).cur_stage,0);
  assert.equal(f.call(19037,{times:1}).res,1);
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(19036,{activity_id:1103}).status,2);assert.equal(f.call(19037,{times:1}).res,0);
 }finally{f.db.close();}
});
