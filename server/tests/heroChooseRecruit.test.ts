import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { HeroChooseRecruitModule } from '../src/game/modules/activity/heroChooseRecruit.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { ActivityCommonModule,getActivitySave } from '../src/game/modules/activity/common.ts';
import {heroChooseTerm,heroChooseSave,heroChooseState,heroChooseRoll,heroChooseChoices,heroChoosePool} from '../src/game/services/heroChooseRecruit.ts';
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
 for(const m of [new HeroChooseRecruitModule(),new ActivityCommonModule(),new DrawStatisticsModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 addByLabel(p,'gold',10000);getBag(p);heroChooseSave(p,data);getActivitySave(p);p.flush(true);
 const call=(cmd:number,args={})=>{
  packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});
  for(const r of packets)if(schemas[r.cmd])encode(schemas[r.cmd],r.data,new ByteWriter(),{fillDefaults:false});
  return packets.findLast(r=>r.cmd===cmd)?.data;
 };
 const state=(v=p)=>structuredClone({wallet:getWallet(v),bag:getBag(v),save:heroChooseSave(v,data),heroes:getHeroes(v),activity:getActivitySave(v)});
 return{db,repo,data,world,p,call,packets,state,at:(iso:string)=>now=Date.parse(iso)/1000,
  reload:()=>state(new Player(repo,repo.getRole(p.rid)!))};
}
function random<T>(values:number[],action:()=>T):T{
 const old=Math.random;let n=0;Math.random=()=>values[n++%values.length];
 try{return action();}finally{Math.random=old;}
}
test('choice recruitment real four UP heroes,4401 route and original schedules',()=>{
 const f=fixture();try{
  const t=heroChooseTerm(f.world)!;assert.equal(t.id,1038002);assert.equal(t.activityId,4401);assert.equal(t.entrance,1);
  const r=f.call(19340);assert.equal(r.status,1);assert.equal(r.up_list.length,4);assert.equal(r.stage_list.length,5);
  assert.equal(r.up_list.filter((r:any)=>r.status===1).length,1);assert.equal(r.up_list[0].base_id,105140);
  f.call(19002);assert.equal(f.packets.find(r=>r.cmd===19002).data.activity_list.find((r:any)=>r.activity_id===4401).status,1);
  f.p.row.lev=29;assert.equal(f.call(19341,{times:1}).res,0);assert.equal(f.call(19342,{base_id:105140}).res,0);
  f.world.deps.config.openTime=1;assert.equal(heroChooseTerm(f.world),undefined);
  f.at('2020-04-24T12:00:00+08:00');assert.equal(heroChooseTerm(f.world)!.local,false);
 }finally{f.db.close();}
});
test('changing selected UP retains total,pity,cooldown and claimed stages while refreshing pending fragments',()=>{
 const f=fixture();try{
  const t=heroChooseTerm(f.world)!,s=heroChooseState(f.world,f.p,t);s.total=99;s.sinceUp=99;s.freeAt=123;s.claimed=[10];f.p.set('heroChooseRecruit',s);f.p.flush(true);
  const choice=heroChooseChoices(f.world,t)[1].uphero_id;assert.equal(f.call(19342,{base_id:choice}).res,1);
  const saved=heroChooseSave(f.p,f.data);assert.equal(saved.selected,choice);assert.equal(saved.sinceUp,99);assert.equal(saved.total,99);assert.equal(saved.freeAt,123);assert.deepEqual(saved.claimed,[10]);
  const push=f.packets.find(r=>r.cmd===19344).data;assert.equal(push.stage_list.find((r:any)=>r.stage===30).items[0].base_id,choice);
  assert.deepEqual(f.reload(),f.state());const before=f.state();assert.equal(f.call(19342,{base_id:101010}).res,0);assert.deepEqual(f.state(),before);
  const draw=f.call(19341,{times:1});assert.equal(draw.res,1);assert.equal(draw.hero_list[0].base_id,choice);assert.equal(draw.left_up_times,100);assert.equal(getHeroes(f.p).heroes[0].star,5);
 }finally{f.db.close();}
});
test('free and token draws add real complete heroes and exact local experience before native result',()=>{
 const f=fixture();try{
  addItem(f.p,1000290,10);const before=getByLabel(f.p,'hero_exp'),r=random([0,0],()=>f.call(19341,{times:1}));
  assert.equal(r.res,1);assert.equal(getByLabel(f.p,'gold'),10000);assert.equal(countItem(f.p,1000290),10);assert.equal(getByLabel(f.p,'hero_exp')-before,5000);
  assert.equal(getHeroes(f.p).heroes.length,1);assert.equal(getHeroes(f.p).heroes[0].base_id,r.hero_list[0].base_id);assert.equal(getHeroes(f.p).heroes[0].star,3);
  const ten=random([0,0],()=>f.call(19341,{times:10}));assert.equal(ten.res,1);assert.equal(ten.hero_list.length,10);assert.equal(countItem(f.p,1000290),0);
  assert.ok(getHeroes(f.p).heroes.slice(1).some(r=>r.star>=4));assert.equal(getByLabel(f.p,'hero_exp')-before,55000);
  assert.ok(f.packets.findIndex(r=>r.cmd===20000)<f.packets.findIndex(r=>r.cmd===19341));assert.equal(f.packets.find(r=>r.cmd===19344).data.cur_stage,11);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('exact220/2000 gold fallback and consumption,no mixed token-gold batch and no double fee',()=>{
 const f=fixture();try{
  f.call(19341,{times:1});addItem(f.p,1000290,9);f.call(19341,{times:10});assert.equal(countItem(f.p,1000290),9);assert.equal(getByLabel(f.p,'gold'),8000);
  for(let n=0;n<9;n++)f.call(19341,{times:1});assert.equal(getByLabel(f.p,'gold'),8000);assert.equal(countItem(f.p,1000290),0);
  f.call(19341,{times:1});assert.equal(getByLabel(f.p,'gold'),7780);assert.equal(getActivitySave(f.p).consume!.total,2220);
  assert.deepEqual(f.call(12390).stat_list.find((r:any)=>r.type===14),{type:14,today_num:21,max:1000});assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('each original period and all four selected weighted pools guarantee exact selected hero at100',()=>{
 const f=fixture();try{
  for(const row of f.data.records<any>('activity_data','2').filter(r=>r.type===44)){
   f.at(new Date((row.start_time+3600)*1000).toISOString());const t=heroChooseTerm(f.world)!;
   for(const choice of heroChooseChoices(f.world,t)){
    const s=heroChooseState(f.world,f.p,t);s.selected=choice.uphero_id;s.sinceUp=98;
    const pool=heroChoosePool(f.world,t,s.selected),sum=pool.groups.reduce((n,r)=>n+Number(r.weight),0),index=pool.groups.findIndex(r=>r.type===2),offset=pool.groups.slice(0,index).reduce((n,r)=>n+Number(r.weight),0);
    const other=random([(offset+1)/sum,0],()=>heroChooseRoll(f.world,t,s));assert.equal(other.star,5);assert.notEqual(other.base_id,s.selected);assert.equal(s.sinceUp,99);
    const up=heroChooseRoll(f.world,t,s);assert.equal(up.base_id,s.selected);assert.equal(up.star,5);assert.equal(s.sinceUp,0);
   }
  }
 }finally{f.db.close();}
});
test('choice-specific stage fragments issued to current selection once,claim state survives selection changes',()=>{
 const f=fixture();try{
  const t=heroChooseTerm(f.world)!,s=heroChooseState(f.world,f.p,t);s.total=30;f.p.set('heroChooseRecruit',s);
  assert.equal(f.call(19343,{stage:60}).res,0);assert.equal(f.call(19343,{stage:10}).res,1);assert.equal(countItem(f.p,1000290),2);
  const choice=heroChooseChoices(f.world,t)[2].uphero_id;f.call(19342,{base_id:choice});assert.equal(f.call(19343,{stage:30}).res,1);assert.equal(countItem(f.p,choice),5);
  assert.ok(f.packets.findIndex(r=>r.cmd===17000)<f.packets.findIndex(r=>r.cmd===19343));assert.equal(f.packets.find(r=>r.cmd===19344).data.stage_list[1].status,2);
  f.call(19342,{base_id:heroChooseChoices(f.world,t)[3].uphero_id});const before=f.state();assert.equal(f.call(19343,{stage:30}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);
 }finally{f.db.close();}
});
for(const cmd of [19341,19342,19343])test('choice '+cmd+' partial database failure rolls back complete heroes,selection,all resources and progress',()=>{
 const f=fixture();try{
  f.call(19341,{times:10});const before=f.state(),write=f.repo.saveModule.bind(f.repo),args=cmd===19341?{times:10}:cmd===19342?{base_id:205140}:{stage:10};
  f.repo.saveModule=(...a)=>{write(...a);throw Error('injected choice failure');};assert.equal(f.call(cmd,args).res,0);
  assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);assert.ok(!f.packets.some(r=>[17000,20000,17021,12391,19344].includes(r.cmd)));
  f.repo.saveModule=write;assert.equal(f.call(cmd,args).res,1);
 }finally{f.db.close();}
});
test('capacity validates whole batch before debit/free cooldown and malformed requests do not mutate',()=>{
 const f=fixture();try{
  for(const times of [0,2,-1,1.5,11,256])assert.equal(f.call(19341,{times}).res,0);
  fillTo(f.p,9);const before=f.state();assert.equal(f.call(19341,{times:10}).res,0);assert.deepEqual(f.state(),before);
  fillTo(f.p,0);const zero=f.state();assert.equal(f.call(19341,{times:1}).res,0);assert.deepEqual(f.state(),zero);
 }finally{f.db.close();}
});
test('daily counter,24hour free,weekly reset and time rollback retain monotonic protection',()=>{
 const f=fixture();try{
  const t=heroChooseTerm(f.world)!,s=heroChooseState(f.world,f.p,t);s.dailyDay='2026-10-23';s.dailyUsed=999;f.p.set('heroChooseRecruit',s);
  f.call(19341,{times:1});const before=f.state();assert.equal(f.call(19341,{times:1}).res,0);assert.deepEqual(f.state(),before);
  f.at('2026-10-24T00:00:00+08:00');assert.equal(f.call(19340).left_free_times,0);assert.equal(f.call(19341,{times:10}).res,1);
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===14).today_num,10);
  f.at('2026-10-24T12:00:00+08:00');assert.equal(f.call(19340).left_free_times,1);
  f.at('2026-10-26T12:00:00+08:00');assert.equal(f.call(19340).cur_stage,0);assert.equal(f.call(19341,{times:1}).res,1);
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(19340).status,2);assert.equal(f.call(19341,{times:1}).res,0);assert.equal(f.call(19342,{base_id:105140}).res,0);assert.equal(f.call(19343,{stage:10}).res,0);
 }finally{f.db.close();}
});
