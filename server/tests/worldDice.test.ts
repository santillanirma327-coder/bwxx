import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WorldDiceModule, getWorldDiceSave } from '../src/game/modules/worldDice.ts';
import { getRechargeSave } from '../src/game/modules/recharge.ts';
import { addRes, getWallet, getRes } from '../src/game/services/wallet.ts';
import { addItem, getBag, countItem } from '../src/game/services/item.ts';
import { RES_ATTR, resourceLabelOfItem, labelToAttr } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { DailyTaskModule, getDailyTaskSave } from '../src/game/modules/dailyTask.ts';
import { AchieveModule, getAchieveSave } from '../src/game/modules/achieve.ts';

function fixture(level=140){
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');
  const account=repo.findOrCreateAccount({account:'world-dice',zoneId:1});
  const player=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'Dice',lev:level,career:0,sex:1,realm:0,gold:0}));
  const handlers=new Map<number,any>(),packets:{cmd:number;data:any}[]=[];
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>Date.parse('2026-10-22T15:59:59Z')/1000,log:{info(){},warn(){},error(){}},getOnline:()=>null};
  const session:any={player,world,send(cmd:number,payload:any){packets.push({cmd,data:structuredClone(payload)});}};
  new WorldDiceModule().register({on:(cmd,fn)=>handlers.set(cmd,fn)});
  const call=(cmd:number,args={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});};
  const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
  // Fix only the RNG's source, retaining all real config weights, paths, costs and grants.
  const random=(value:number,cmd:number)=>{const original=Math.random;Math.random=()=>value;try{call(cmd);}finally{Math.random=original;}};
  getBag(player);getWallet(player);getRechargeSave(player);random(0,20501);player.flush(true);
  const snapshot=(p=player)=>structuredClone({dice:getWorldDiceSave(p),wallet:getWallet(p),bag:getBag(p),recharge:getRechargeSave(p)});
  const reload=()=>new Player(repo,repo.getRole(player.rid)!);
  const progression=()=>{const daily=new DailyTaskModule();daily.register({on:(cmd,fn)=>handlers.set(cmd,fn)});new AchieveModule().register({on:(cmd,fn)=>handlers.set(cmd,fn)});daily.onEnter({world,session} as any);call(12501);player.flush(true);};
  return{db,repo,data,player,world,call,last,random,snapshot,reload,packets,progression,save:()=>getWorldDiceSave(player)};
}

test('actual endpoint completes daily task 16 and cumulative cloud-travel achievement once, with durable configured rewards',()=>{
  const f=fixture();try{
    f.progression();f.save().index=24;f.player.markDirty('worldDice');f.player.flush(true);
    f.random(.999999,20502);assert.equal(f.last(20502).res,1);
    assert.equal((f.save() as any).completedRounds,1);
    assert.equal(getDailyTaskSave(f.player).tasks['16'].progress,1);assert.equal(getDailyTaskSave(f.player).tasks['16'].status,1);
    f.call(12501);assert.equal(f.last(12501).achieve_list.find((a:any)=>a.id===5101).status,1);
    f.call(12503,{id:5101});assert.equal(f.last(12503).res,1);assert.equal(countItem(f.reload(),1000390),1);assert.equal(countItem(f.reload(),7000201),1);
    f.call(30503,{task_id:16});assert.equal(f.last(30503).res,1);assert.equal(getDailyTaskSave(f.reload()).tasks['16'].status,2);
    const settled=f.snapshot();f.call(20502);assert.equal(f.last(20502).res,0);assert.deepEqual(f.snapshot(),settled);
    assert.equal((getWorldDiceSave(f.reload()) as any).completedRounds,1);assert.equal(getAchieveSave(f.reload()).entries['5101'].status,2);
  }finally{f.db.close();}
});

test('completed cloud-travel rounds accumulate across paid reset and Shanghai dates without completing a new day prematurely',()=>{
  const f=fixture();try{
    f.progression();f.save().index=24;f.random(0,20502);assert.equal((f.save() as any).completedRounds,1);
    getRechargeSave(f.player).daily_date=f.save().day;addRes(f.player,RES_ATTR.every_day_charge,6);f.player.markDirty('recharge');
    f.random(0,20503);assert.equal(f.last(20503).res,1);assert.equal((f.save() as any).completedRounds,1);
    f.save().index=24;f.random(0,20502);assert.equal((f.save() as any).completedRounds,2);assert.equal(getDailyTaskSave(f.player).tasks['16'].progress,1);
    const oldDaily=structuredClone(getDailyTaskSave(f.player));
    f.world.now=()=>Date.parse('2026-10-23T00:00:00+08:00')/1000;f.random(0,20501);f.call(30501);
    assert.equal((f.save() as any).completedRounds,2);assert.equal(f.save().index,1);
    assert.deepEqual(f.last(30501).task_list.find((r:any)=>r.task_id===16),{task_id:16,progress:0,status:0});
    assert.deepEqual(getDailyTaskSave(f.player),oldDaily,'daily query projects today without rewriting yesterday\'s ledger');
    f.save().index=24;f.random(0,20502);assert.equal((f.save() as any).completedRounds,3);assert.equal(getDailyTaskSave(f.player).tasks['16'].status,1);
    f.world.now=()=>Date.parse('2026-10-22T23:59:59+08:00')/1000;f.random(0,20501);assert.equal((f.save() as any).completedRounds,3);
    assert.equal((getWorldDiceSave(f.reload()) as any).completedRounds,3);
  }finally{f.db.close();}
});

test('legacy cloud-travel migration recovers only its still-provable completed rounds before rollover, once',()=>{
  const f=fixture();try{
    f.progression();delete (f.save() as any).completedRounds;f.save().round=2;f.save().index=25;f.save().day='2026-10-21';f.player.markDirty('worldDice');f.player.flush(true);
    f.call(12501);assert.equal(f.last(12501).achieve_list.find((a:any)=>a.id===5101).progress,2);
    f.random(0,20501);assert.equal(f.save().round,1);assert.equal(f.save().index,1);assert.equal((f.save() as any).completedRounds,2);
    for(let i=0;i<3;i++)f.random(0,20501);assert.equal((getWorldDiceSave(f.reload()) as any).completedRounds,2);
    assert.equal(getDailyTaskSave(f.player).tasks['16'],undefined);
  }finally{f.db.close();}
});

test('endpoint rewards, lifetime round, daily progress and notifications all roll back on partial write and retry once',()=>{
  const f=fixture();try{
    f.progression();f.save().index=24;f.player.markDirty('worldDice');f.player.flush(true);
    const before=f.snapshot(),daily=structuredClone(getDailyTaskSave(f.player)),persist=f.repo.saveModule.bind(f.repo);let writes=0;
    f.repo.saveModule=(rid,mod,value)=>{persist(rid,mod,value);if(++writes===2)throw Error('injected endpoint write');};
    f.random(0,20502);assert.equal(f.last(20502).res,0);assert.equal(f.last(30502),undefined);
    assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.reload()),before);assert.deepEqual(getDailyTaskSave(f.reload()),daily);
    f.repo.saveModule=persist;f.random(0,20502);assert.equal(f.last(20502).res,1);assert.equal((f.save() as any).completedRounds,1);
    assert.equal(getDailyTaskSave(f.reload()).tasks['16'].progress,1);assert.equal((getWorldDiceSave(f.reload()) as any).completedRounds,1);
  }finally{f.db.close();}
});

test('world dice is gated at 140, starts at map origin with four free throws and two rounds, stable across relog',()=>{
  const f=fixture(139);try{
    f.call(20502);assert.equal(f.last(20502).res,0);assert.equal(f.player.peek('worldDice'),undefined);
    f.player.row.lev=140;f.random(0,20501);assert.equal(f.last(20501).index,1);assert.equal(f.last(20501).left_free_times,4);
    assert.equal(f.last(20501).max_round,2);assert.equal(f.last(20501).round,1);assert.equal(f.last(20501).percent,0);
    const before=f.snapshot();f.random(.99,20501);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.reload()),before);
  }finally{f.db.close();}
});

test('world dice grants every traversed tile, accurate percent, weighted point and accumulated rewards',()=>{
  const f=fixture();try{
    f.random(.999,20502);const result=f.last(20502);assert.equal(result.res,1);assert.equal(result.point,6);
    assert.equal(result.index,7);assert.equal(result.percent,25);assert.equal(result.left_free_times,3);assert.equal(result.buy_times,0);
    assert.deepEqual(result.reward_list.map((r:any)=>r.index),[2,3,4,5,6,7]);assert.equal(result.reward_list.length,6);
    // RNG at the upper boundary: five ordinary tiles each grant item75 x4000;
    // intermediate box grants 10000 item75 plus the configured empty reward entry.
    assert.equal(result.acc_list.find((r:any)=>r.base_id===75).num,30000);
    assert.equal(getRes(f.player,labelToAttr(resourceLabelOfItem(75)!)!),30000);assert.deepEqual(f.last(20501),undefined);
    assert.equal(f.packets.some(p=>p.cmd===17021),false,'native animation owns reward display');
    f.call(20501);assert.equal(f.last(20501).treasure_list.find((r:any)=>r.index===5).status,1);
    assert.deepEqual(f.snapshot(f.reload()),f.snapshot());
  }finally{f.db.close();}
});

test('world dice consumes four daily free throws before one configured dice per paid throw, never gold',()=>{
  const f=fixture();try{
    addItem(f.player,1000390,2);addRes(f.player,RES_ATTR.gold,1000);
    for(let i=0;i<4;i++){f.random(0,20502);assert.equal(f.last(20502).res,1);assert.equal(f.last(20502).left_free_times,3-i);assert.equal(countItem(f.player,1000390),2);}
    f.random(0,20502);assert.equal(f.last(20502).res,1);assert.equal(f.last(20502).buy_times,1);assert.equal(countItem(f.player,1000390),1);
    f.random(0,20502);assert.equal(f.last(20502).res,1);assert.equal(f.last(20502).buy_times,2);assert.equal(countItem(f.player,1000390),0);
    const before=f.snapshot();f.random(0,20502);assert.equal(f.last(20502).res,0);assert.deepEqual(f.snapshot(),before);assert.equal(getRes(f.player,RES_ATTR.gold),1000);
  }finally{f.db.close();}
});

test('world dice stops at endpoint, grants its configured rewards once and rejects further throws without cost',()=>{
  const f=fixture();try{
    f.save().index=24;f.save().freeUsed=4;addItem(f.player,1000390,1);
    f.random(.999999,20502);assert.equal(f.last(20502).index,25);assert.equal(f.last(20502).percent,100);assert.equal(f.last(20502).is_show,1);
    assert.deepEqual(f.last(20502).reward_list.map((r:any)=>r.index),[25]);assert.equal(countItem(f.player,1000390),0);
    assert.equal(f.last(20502).reward_list[0].item_list.length,2);assert.equal(getRes(f.player,labelToAttr(resourceLabelOfItem(74)!)!),500);assert.equal(countItem(f.player,7001304),80);
    const before=f.snapshot();for(let i=0;i<2;i++){f.random(0,20502);assert.equal(f.last(20502).res,0);assert.deepEqual(f.snapshot(),before);}
  }finally{f.db.close();}
});

test('world dice reset requires completion and todays six yuan, preserves daily free quota, resets round cost tier and allows two rounds',()=>{
  const f=fixture();try{
    f.call(20503);assert.equal(f.last(20503).res,0);f.save().index=25;f.save().freeUsed=4;f.save().buyTimes=3;
    addRes(f.player,RES_ATTR.every_day_charge,5);getRechargeSave(f.player).daily_date=f.save().day;
    f.call(20503);assert.equal(f.last(20503).res,0);assert.equal(f.save().round,1);
    addRes(f.player,RES_ATTR.every_day_charge,1);getRechargeSave(f.player).daily_date='2026-10-21';f.call(20503);assert.equal(f.last(20503).res,0);
    getRechargeSave(f.player).daily_date=f.save().day;f.player.markDirty('recharge');f.random(0,20503);assert.equal(f.last(20503).res,1);
    assert.equal(f.save().round,2);assert.equal(f.save().index,1);assert.equal(f.save().freeUsed,4);assert.equal(f.save().buyTimes,0);
    assert.deepEqual(f.save().accumulated,{});assert.deepEqual(f.save().visited,[]);assert.equal(getRes(f.player,RES_ATTR.every_day_charge),6);
    f.save().index=25;f.call(20503);assert.equal(f.last(20503).res,0);assert.equal(f.save().round,2);
    assert.deepEqual(f.snapshot(f.reload()),f.snapshot());
  }finally{f.db.close();}
});

test('world dice Shanghai midnight resets map, rounds and throws even without prior query; rollback of clock cannot reset again',()=>{
  const f=fixture();try{
    f.save().index=25;f.save().round=2;f.save().freeUsed=4;f.save().buyTimes=12;
    f.world.now=()=>Date.parse('2026-10-22T16:00:00Z')/1000;f.random(0,20502);assert.equal(f.last(20502).res,1);
    assert.equal(f.save().day,'2026-10-23');assert.equal(f.save().round,1);assert.equal(f.save().index,2);assert.equal(f.save().buyTimes,0);assert.equal(f.save().freeUsed,1);
    f.world.now=()=>Date.parse('2026-10-22T15:59:59Z')/1000;f.call(20501);assert.equal(f.last(20501).left_free_times,3);assert.equal(f.save().day,'2026-10-23');
  }finally{f.db.close();}
});

for(const cmd of [20502,20503])test(`world dice ${cmd}: resources, accumulated rewards and progress roll back on partial save; retry durable`,()=>{
  const f=fixture();try{
    f.save().freeUsed=4;addItem(f.player,1000390,1);
    if(cmd===20503){f.save().index=25;addRes(f.player,RES_ATTR.every_day_charge,6);getRechargeSave(f.player).daily_date=f.save().day;f.player.markDirty('recharge');}
    f.player.markDirty('worldDice');f.player.flush(true);const before=f.snapshot();
    const original=f.repo.saveModule.bind(f.repo);let writes=0;
    f.repo.saveModule=(...args)=>{original(...args);if(++writes===1)throw Error('injected world dice partial save');};
    f.random(0,cmd);assert.equal(f.last(cmd).res,0);assert.equal(writes,1);assert.equal(f.last(17021),undefined);assert.equal(f.last(12011),undefined);
    assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.reload()),before);
    f.repo.saveModule=original;f.random(0,cmd);assert.equal(f.last(cmd).res,1);assert.deepEqual(f.snapshot(f.reload()),f.snapshot());
  }finally{f.db.close();}
});

test('world dice missing costs, reward tables or invalid point weights refuse settlement without spending',()=>{
  const f=fixture();try{
    f.save().freeUsed=4;addItem(f.player,1000390,1);f.player.markDirty('worldDice');f.player.flush(true);const before=f.snapshot();
    const records=f.data.records.bind(f.data);f.data.records=((name:string,sheet:string)=>name==='travel_world_data'&&sheet==='7'?[]:records(name,sheet)) as any;
    f.random(0,20502);assert.equal(f.last(20502).res,0);assert.deepEqual(f.snapshot(),before);f.data.records=records;
    const record=f.data.record.bind(f.data);f.data.record=((name:string,sheet:string,id:any)=>name==='travel_world_data'&&sheet==='6'?undefined:record(name,sheet,id)) as any;
    f.random(0,20502);assert.equal(f.last(20502).res,0);assert.deepEqual(f.snapshot(),before);
    f.data.record=((name:string,sheet:string,id:any)=>name==='travel_world_data'&&sheet==='1'&&id==='rand_weight'?{val:'[{9,100}]'}:record(name,sheet,id)) as any;
    f.random(0,20502);assert.equal(f.last(20502).res,0);assert.deepEqual(f.snapshot(),before);
  }finally{f.db.close();}
});
