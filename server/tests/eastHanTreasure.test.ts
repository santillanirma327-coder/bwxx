import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { EastHanTreasureModule } from '../src/game/modules/activity/eastHanTreasure.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { ActivityCommonModule,getActivitySave } from '../src/game/modules/activity/common.ts';
import {eastHanTerm,eastHanSave,eastHanRoll,eastHanState,eastHanShop} from '../src/game/services/eastHanTreasure.ts';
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
 for(const m of [new EastHanTreasureModule(),new ActivityCommonModule(),new DrawStatisticsModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 addByLabel(p,'gold',10000);getBag(p);eastHanSave(p);getActivitySave(p);p.flush(true);
 const call=(cmd:number,args={})=>{
  packets.length=0;handlers.get(cmd)({cmd,data:args,session,world});
  for(const r of packets)if(schemas[r.cmd])encode(schemas[r.cmd],r.data,new ByteWriter(),{fillDefaults:false});
  return packets.findLast(r=>r.cmd===cmd)?.data;
 };
 const state=(v=p)=>structuredClone({wallet:getWallet(v),bag:getBag(v),save:eastHanSave(v),activity:getActivitySave(v)});
 return{db,repo,data,world,p,call,packets,state,at:(iso:string)=>now=Date.parse(iso)/1000,
  reload:()=>state(new Player(repo,repo.getRole(p.rid)!))};
}
function random<T>(values:number[],action:()=>T):T{
 const old=Math.random;let n=0;Math.random=()=>values[n++%values.length];
 try{return action();}finally{Math.random=old;}
}
test('east Han directory exposes actual entrance1/2001 only and keeps real original schedules and level gate',()=>{
 const f=fixture();try{
  const t=eastHanTerm(f.world)!;assert.equal(t.id,1018003);assert.equal(t.activityId,2001);assert.equal(t.entrance,1);assert.equal(t.local,true);
  const r=f.call(19055,{activity_id:2001});assert.equal(r.status,1);assert.equal(r.unique_id,t.id);
  assert.deepEqual(r.stage_list.map((r:any)=>r.stage),[30,50,100,200,300]);
  f.call(19002);assert.equal(f.packets.find(r=>r.cmd===19002).data.activity_list.find((r:any)=>r.activity_id===2001).status,1);
  f.p.row.lev=55;assert.equal(f.call(19056,{times:1}).res,0);
  assert.equal(f.call(19055,{activity_id:2003}).status,2);f.world.deps.config.openTime=1;assert.equal(eastHanTerm(f.world),undefined);
  f.at('2020-05-08T12:00:00+08:00');assert.equal(eastHanTerm(f.world)!.local,false);
 }finally{f.db.close();}
});
test('east Han real free and token ten yield configured items, exact experience and one secret point per draw, persisted before popup',()=>{
 const f=fixture();try{
  addItem(f.p,1000190,10);const r=random([0,0],()=>f.call(19056,{times:1}));assert.equal(r.res,1);
  assert.equal(countItem(f.p,r.item_list[0].base_id),1);assert.equal(countItem(f.p,1000190),10);assert.equal(getByLabel(f.p,'gold'),10000);
  assert.equal(getByLabel(f.p,'hero_exp'),5000);assert.equal(getByLabel(f.p,'secret'),1);
  const ten=random([0,0],()=>f.call(19056,{times:10}));assert.equal(ten.res,1);assert.equal(ten.item_list.length,10);
  assert.ok(ten.item_list.some((r:any)=>Number(f.data.record<any>('item_data','get_data',r.base_id)!.color)>=3&&r.base_id>=9030000));
  assert.equal(getByLabel(f.p,'hero_exp'),55000);assert.equal(getByLabel(f.p,'secret'),11);assert.equal(countItem(f.p,1000190),0);
  assert.ok(f.packets.findIndex(r=>r.cmd===17000)<f.packets.findIndex(r=>r.cmd===19056));
  assert.ok(f.packets.findIndex(r=>r.cmd===17021)<f.packets.findIndex(r=>r.cmd===19056));assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('east Han exact220/2000 gold fallback tracks consumption, and full ten requires ten tokens rather than mixed currency',()=>{
 const f=fixture();try{
  f.call(19056,{times:1});addItem(f.p,1000190,9);
  assert.equal(f.call(19056,{times:10}).res,1);assert.equal(countItem(f.p,1000190),9);assert.equal(getByLabel(f.p,'gold'),8000);
  for(let i=0;i<9;i++)assert.equal(f.call(19056,{times:1}).res,1);
  assert.equal(f.call(19056,{times:1}).res,1);assert.equal(getByLabel(f.p,'gold'),7780);assert.equal(getActivitySave(f.p).consume!.total,2220);
  assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('east Han thirtieth guarantees orange, hundredth prioritizes red and resets both; orange alone does not reset red',()=>{
 const f=fixture();try{
  const t=eastHanTerm(f.world)!,s=eastHanState(f.p,t);s.sinceOrange=29;s.sinceRed=28;
  const orange=random([0,0],()=>eastHanRoll(f.world,t,s));assert.equal(orange.type,2);assert.equal(s.sinceOrange,0);assert.equal(s.sinceRed,29);
  s.sinceOrange=29;s.sinceRed=99;const red=random([.999,0],()=>eastHanRoll(f.world,t,s));
  assert.ok(red.type<=1);assert.equal(s.sinceRed,0);assert.equal(s.sinceOrange,0);
  assert.equal(Number(f.data.record<any>('item_data','get_data',red.base_id)!.color),5);
 }finally{f.db.close();}
});
test('east Han ordinary red/UP retain original relative group weights, and all matching original pools remain valid',()=>{
 const f=fixture();try{
  const t=eastHanTerm(f.world)!,s=eastHanState(f.p,t);
  const groups=f.data.records<any>('activity_east_han_data','2').filter(r=>r.group===t.config.normal_group);
  const total=groups.reduce((n,r)=>n+Number(r.weight),0);
  for(const type of [1,0]){
   const index=groups.findIndex(r=>r.type===type),prefix=groups.slice(0,index).reduce((n,r)=>n+Number(r.weight),0);
   const pick=random([(prefix+Number(groups[index].weight)/2)/total,0],()=>eastHanRoll(f.world,t,s));
   assert.equal(pick.type,1);assert.equal(pick.up,type===0);
  }
  const terms=f.data.records<any>('activity_data','2').filter(r=>r.type===20&&f.data.records<any>('activity_east_han_data','1').some(c=>c.unique_id===r.id));
  assert.ok(terms.length>6);
  for(const r of terms){
   f.at(new Date((r.start_time+3600)*1000).toISOString());const tt=eastHanTerm(f.world)!,ss=eastHanState(f.p,tt);
   ss.sinceRed=99;assert.ok(eastHanRoll(f.world,tt,ss).type<=1);
  }
 }finally{f.db.close();}
});
test('east Han real config cumulative rewards enforce thresholds and reject repeat claims',()=>{
 const f=fixture();try{
  assert.equal(f.call(19057,{stage:30}).res,0);for(let i=0;i<3;i++)f.call(19056,{times:10});
  assert.equal(f.call(19057,{stage:30}).res,1);assert.equal(countItem(f.p,1000190),3);
  assert.equal(f.call(19057,{stage:30}).res,0);assert.equal(f.call(19057,{stage:50}).res,0);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('east Han original secret-point shop validates current term, level, batch quantity and purchase cap with atomic precise resources',()=>{
 const f=fixture();try{
  const t=eastHanTerm(f.world)!,row=eastHanShop(f.world,t)[0],price=Number(Object.values(row.price)[0].num),reward=Number(Object.values(row.award)[0].base_id);
  assert.equal(f.call(19058).buy_list.find((r:any)=>r.shop_id===row.id).num,0);
  for(const num of [0,-1,1.5,1001])assert.equal(f.call(19059,{shop_id:row.id,num}).res,0);
  assert.equal(f.call(19059,{shop_id:999999,num:1}).res,0);assert.equal(f.call(19059,{shop_id:row.id,num:1}).res,0);
  addByLabel(f.p,'secret',price+100);f.p.row.lev=Number(row.level)-1;assert.equal(f.call(19059,{shop_id:row.id,num:1}).res,0);
  f.p.row.lev=200;assert.equal(f.call(19059,{shop_id:row.id,num:1}).res,1);assert.equal(countItem(f.p,reward),1);
  assert.equal(getByLabel(f.p,'secret'),100);assert.equal(f.call(19059,{shop_id:row.id,num:1}).res,0);
  assert.equal(f.call(19058).buy_list.find((r:any)=>r.shop_id===row.id).num,1);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
test('east Han zero purchase cap is genuinely unlimited and batches multiply exact configured rewards and points',()=>{
 const f=fixture();try{
  const row=eastHanShop(f.world,eastHanTerm(f.world)!).find(r=>r.purchase_times===0)!;assert.ok(row);
  const cost=Number(Object.values(row.price)[0].num),award=Object.values(row.award)[0],bid=Number(award.base_id),quantity=Number(award.num);
  addByLabel(f.p,'secret',cost*7);const before=countItem(f.p,bid);
  assert.equal(f.call(19059,{shop_id:row.id,num:3}).res,1);assert.equal(f.call(19059,{shop_id:row.id,num:4}).res,1);
  assert.equal(countItem(f.p,bid)-before,quantity*7);assert.equal(getByLabel(f.p,'secret'),0);
  assert.equal(f.call(19058).buy_list.find((r:any)=>r.shop_id===row.id).num,7);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
for(const cmd of [19056,19057,19059])test('east Han '+cmd+' injected partial persistence failure restores costs, inventory, guarantees, stage and shop then permits retry',()=>{
 const f=fixture();try{
  for(let i=0;i<3;i++)f.call(19056,{times:10});addByLabel(f.p,'secret',500);f.p.flush(true);
  const row=eastHanShop(f.world,eastHanTerm(f.world)!)[0],args=cmd===19056?{times:10}:cmd===19057?{stage:30}:{shop_id:row.id,num:1};
  const before=f.state(),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...a)=>{write(...a);throw Error('injected eastHan');};
  assert.equal(f.call(cmd,args).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);
  assert.ok(!f.packets.some(p=>[17000,17021,12391].includes(p.cmd)));f.repo.saveModule=write;assert.equal(f.call(cmd,args).res,1);
 }finally{f.db.close();}
});
test('east Han Shanghai daily counter and24h cooldown only advance and weekly reset cannot reopen a prior term',()=>{
 const f=fixture();try{
  const s=eastHanState(f.p,eastHanTerm(f.world)!);s.dailyDay='2026-10-23';s.dailyUsed=999;f.p.set('eastHanTreasure',s);
  f.call(19056,{times:1});assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===9).today_num,1000);
  assert.equal(f.call(19056,{times:1}).res,0);f.at('2026-10-24T00:00:00+08:00');
  assert.equal(f.call(19055,{activity_id:2001}).left_free_times,0);assert.equal(f.call(19056,{times:10}).res,1);
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(12390).stat_list.find((r:any)=>r.type===9).today_num,10);
  f.at('2026-10-24T12:00:00+08:00');assert.equal(f.call(19055,{activity_id:2001}).left_free_times,1);
  f.at('2026-10-26T12:00:00+08:00');assert.equal(f.call(19055,{activity_id:2001}).cur_stage,0);assert.equal(f.call(19056,{times:1}).res,1);
  f.at('2026-10-23T12:00:00+08:00');assert.equal(f.call(19055,{activity_id:2001}).status,2);assert.equal(f.call(19056,{times:1}).res,0);
 }finally{f.db.close();}
});
