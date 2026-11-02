import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db}from '../src/db/db.ts';
import {Repo}from '../src/db/repo.ts';
import {Player}from '../src/game/player.ts';
import {GameData}from '../src/data/configLoader.ts';
import {JadeMineModule,getJadeMineSave}from '../src/game/modules/jadeMine.ts';
import {RechargeModule,getRechargeSave}from '../src/game/modules/recharge.ts';
import {getBag,addItem,countItem}from '../src/game/services/item.ts';
import {getWallet,addRes,getRes}from '../src/game/services/wallet.ts';
import {RES_ATTR}from '../src/game/services/attrs.ts';
import {WORLD_DEPS}from '../tools/testEnv.ts';

function fixture(lev=140){
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');
  const a=repo.findOrCreateAccount({account:'mine',zoneId:1});
  const player=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Mine',lev,career:0,sex:1,realm:0,gold:0}));
  const handlers=new Map<number,any>(),packets:{cmd:number;data:any}[]=[];
  const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>Date.parse('2026-10-23T02:00:00Z')/1000,log:{info(){},warn(){},error(){}},getOnline:()=>null};
  const session:any={player,world,send(cmd:number,payload:any){packets.push({cmd,data:structuredClone(payload)});}};
  const reg:any={on:(cmd:number,fn:any)=>handlers.set(cmd,fn)};new JadeMineModule().register(reg);new RechargeModule().register(reg);
  const call=(cmd:number,payload={})=>{packets.length=0;handlers.get(cmd)({cmd,data:payload,world,session});};
  const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
  getBag(player);getWallet(player);getRechargeSave(player);call(20101);player.flush(true);
  const save=()=>getJadeMineSave(player),reload=()=>new Player(repo,repo.getRole(player.rid)!);
  const snapshot=(p=player)=>structuredClone({mine:getJadeMineSave(p),bag:getBag(p),wallet:getWallet(p),recharge:getRechargeSave(p)});
  const fund=()=>{addItem(player,4000001,10);addItem(player,4000002,10);addRes(player,RES_ATTR.gold,1000);};
  const start=(id=1,shovel_id=4000001)=>call(20102,{id,shovel_id});
  return{db,repo,data,player,world,session,packets,call,last,save,reload,snapshot,fund,start};
}
test('jade mine 124/125 unlock and slot 154/155 boundary; privilege and tool allowlist are authoritative',()=>{
  const f=fixture(124);try{
    f.fund();f.start();assert.equal(f.last(20102).res,0);assert.equal(countItem(f.player,4000001),10);
    f.player.row.lev=125;f.start();assert.equal(f.last(20102).res,1);assert.equal(countItem(f.player,4000001),9);
    f.start(5);assert.equal(f.last(20102).res,0);
    f.player.row.lev=154;f.start(7);assert.equal(f.last(20102).res,0);f.player.row.lev=155;f.start(7);assert.equal(f.last(20102).res,1);
    addItem(f.player,4000003,1);f.start(8,4000003);assert.equal(f.last(20102).res,0);assert.equal(countItem(f.player,4000003),1);
    for(const id of [0,9,-1,1.5]){f.start(id);assert.equal(f.last(20102).res,0);}
  }finally{f.db.close();}
});
test('jade mine four occupied slots consume four green shovels, immutable configured reward/time, no gold, relog durable',()=>{
  const f=fixture();try{
    f.fund();for(let id=1;id<=4;id++){f.start(id,4000002);assert.equal(f.last(20102).res,1);}
    assert.equal(countItem(f.player,4000002),6);assert.equal(countItem(f.player,4000001),10);assert.equal(getRes(f.player,RES_ATTR.gold),1000);
    const pool=f.data.records<any>('jade_mine_data','4').filter(r=>r.shovel_id===4000002&&r.min_id<=1&&r.max_id>=1).map(r=>r.item_id);
    for(const s of f.save().slots.filter(s=>s.id<=4)){assert.equal(s.end_time,f.world.now()+32400);assert.ok(pool.includes(s.item_id));}
    const before=f.snapshot();f.start(1,4000002);assert.equal(f.last(20102).res,0);assert.deepEqual(f.snapshot(),before);
    f.call(20110);assert.equal(f.last(20110).count,0,'points awarded upon collection, not dispatch');assert.deepEqual(f.snapshot(f.reload()),f.snapshot());
  }finally{f.db.close();}
});
test('jade mine collect due only including expired privilege slots, rejects early/duplicate and preserves unfinished slot',()=>{
  const f=fixture();try{
    f.fund();getRechargeSave(f.player).privilege['75']=f.world.now()+100;f.player.markDirty('recharge');
    f.start(5,4000002);assert.equal(f.last(20102).res,1);f.start(1);f.call(20104,{id:1});assert.equal(f.last(20104).res,0);
    const item=f.save().slots.find(s=>s.id===5)!.item_id;
    f.world.now=()=>Date.parse('2026-10-23T02:00:00Z')/1000+32400;f.start(2,4000002);
    f.call(20106);assert.equal(f.last(20106).res,1);assert.equal(countItem(f.player,item)>=1,true);
    assert.equal(f.save().slots.find(s=>s.id===5)!.shovel_id,0);assert.equal(f.save().slots.find(s=>s.id===2)!.shovel_id,4000002);
    assert.equal(f.last(20110).count,4);assert.equal(f.last(17021).list.length>0,true);
    const before=f.snapshot();f.call(20106);assert.equal(f.last(20106).res,0);assert.deepEqual(f.snapshot(),before);
    f.start(5);assert.equal(f.last(20102).res,0);assert.deepEqual(f.snapshot(f.reload()),f.snapshot());
  }finally{f.db.close();}
});
test('jade mine first reward and free acceleration are lifetime once, speed only completes, later price follows remaining-time table',()=>{
  const f=fixture();try{
    f.fund();f.call(20105);assert.equal(f.last(20105).res,1);assert.equal(countItem(f.player,4000001),14);
    f.call(20105);assert.equal(f.last(20105).res,0);assert.equal(countItem(f.player,4000001),14);
    f.start();f.call(20103,{id:1});assert.equal(f.last(20103).res,1);assert.equal(f.save().slots[0].end_time,f.world.now());
    assert.equal(getRes(f.player,RES_ATTR.gold),1000);assert.equal(f.save().order.count,0);assert.notEqual(f.save().slots[0].shovel_id,0);
    f.call(20103,{id:1});assert.equal(f.last(20103).res,0);
    f.start(2,4000002);f.call(20103,{id:2});assert.equal(f.last(20103).res,1);assert.equal(getRes(f.player,RES_ATTR.gold),910);
    f.call(20106);assert.equal(f.save().order.count,4);assert.equal(f.save().slots[0].shovel_id,0);
    assert.deepEqual(f.snapshot(f.reload()),f.snapshot());
  }finally{f.db.close();}
});
test('jade mine paid speed insufficient gold and invalid targets do not change slot or resources',()=>{
  const f=fixture();try{
    f.save().freeSpeedUsed=true;addItem(f.player,4000001,1);f.start();const before=f.snapshot();
    f.call(20103,{id:1});assert.equal(f.last(20103).res,0);assert.deepEqual(f.snapshot(),before);
    for(const cmd of [20103,20104]){f.call(cmd,{id:6});assert.equal(f.last(cmd).res,0);assert.deepEqual(f.snapshot(),before);}
  }finally{f.db.close();}
});
test('mining points unlock exact ordinary order tier once; advanced purchase grants 1280 gold once and retroactive advanced tier',()=>{
  const f=fixture();try{
    f.fund();f.start();f.call(20103,{id:1});f.call(20106);assert.equal(f.save().order.count,1);
    f.call(20112,{count:10});assert.equal(f.last(20112).res,0);
    const row=f.data.records<any>('jade_mine_order_data','yszlreward').find(r=>r.term_id===3&&r.num===1);
    const base=Number(row.award[0].base_id),initial=countItem(f.player,base);
    f.call(20112,{count:1});assert.equal(f.last(20112).res,1);assert.equal(countItem(f.player,base),initial+row.award[0].num);
    assert.deepEqual(f.save().order.normal,[1]);f.call(20112,{count:1});assert.equal(f.last(20112).res,0);
    addRes(f.player,RES_ATTR.gold,1280);const gold=getRes(f.player,RES_ATTR.gold);f.call(12302,{type:20,reward_id:1303});assert.equal(f.last(12302).res,1);
    assert.equal(getRes(f.player,RES_ATTR.gold)-gold,0);assert.equal(f.save().order.is_adv,1);
    assert.equal(getRes(f.player,RES_ATTR.every_day_charge),0);assert.equal(getRechargeSave(f.player).total_yuan,0);
    f.call(20112,{count:1});assert.equal(f.last(20112).res,1);assert.deepEqual(f.save().order.advanced,[1]);
    const before=f.snapshot();f.call(12302,{type:20,reward_id:1303});assert.equal(f.last(12302).res,0);assert.deepEqual(f.snapshot(),before);
    f.call(20112,{count:1});assert.equal(f.last(20112).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.reload()),before);
  }finally{f.db.close();}
});
test('local monthly order resets at Shanghai boundary without erasing mining jobs; clock rollback never reopens previous awards',()=>{
  const f=fixture();try{
    f.fund();f.world.now=()=>Date.parse('2026-10-31T15:59:59Z')/1000;f.start();const job=structuredClone(f.save().slots[0]);
    f.save().order.count=20;f.save().order.is_adv=1;f.save().order.normal=[1];
    f.world.now=()=>Date.parse('2026-10-31T16:00:00Z')/1000;f.call(20110);
    assert.equal(f.save().order.period,'2026-11');assert.equal(f.last(20110).count,0);assert.equal(f.last(20110).is_adv,0);assert.deepEqual(f.save().order.normal,[]);assert.deepEqual(f.save().slots[0],job);
    f.world.now=()=>Date.parse('2026-10-31T15:59:59Z')/1000;f.call(20110);assert.equal(f.save().order.period,'2026-11');assert.equal(f.last(20110).status,0);
  }finally{f.db.close();}
});
test('jade mine shovel combination charges 3 white plus 50000 coin per output; malformed, insufficient funds and unknown recipes reject atomically',()=>{
  const f=fixture();try{
    f.fund();f.call(17057,{base_id:4000001,num:2});assert.equal(f.last(17057).res,0);assert.equal(countItem(f.player,4000001),10);
    addRes(f.player,RES_ATTR.coin,100000);f.call(17057,{base_id:4000001,num:2});assert.equal(f.last(17057).res,1);
    assert.equal(countItem(f.player,4000001),4);assert.equal(countItem(f.player,4000002),12);assert.equal(getRes(f.player,RES_ATTR.coin),0);assert.equal(getRes(f.player,RES_ATTR.gold),1000);
    const before=f.snapshot();for(const payload of [{base_id:4000002,num:1},...[-1,0,1.5,32768].map(num=>({base_id:4000001,num}))]){
      f.call(17057,payload);assert.equal(f.last(17057).res,0);assert.deepEqual(f.snapshot(),before);
    }
    assert.deepEqual(f.snapshot(f.reload()),before);
  }finally{f.db.close();}
});
for(const cmd of [17057,20102,20103,20104,20105,20106,20112,12302])test(`jade mine ${cmd} partial SQLite save rolls back progress, costs, rewards and notices; retry durable`,()=>{
  const f=fixture();try{
    f.fund();let payload:any={id:1,shovel_id:4000002};
    if([20103,20104,20106].includes(cmd)){f.start(1,4000002);if(cmd!==20103)f.world.now=()=>f.save().slots[0].end_time;}
    if(cmd===20112){f.save().order.count=10;payload={count:10};}
    if(cmd===20103)f.save().freeSpeedUsed=true;
    if(cmd===12302){addRes(f.player,RES_ATTR.gold,1280);payload={type:20,reward_id:1303};}
    if(cmd===17057){addRes(f.player,RES_ATTR.coin,100000);payload={base_id:4000001,num:2};}
    f.player.markDirty('jadeMine');f.player.flush(true);const before=f.snapshot();
    const original=f.repo.saveModule.bind(f.repo);let writes=0;
    f.repo.saveModule=(...args)=>{original(...args);if(++writes===2)throw Error('mine partial save');};
    f.call(cmd,payload);assert.equal(f.last(cmd).res,0);assert.equal(writes,2);assert.equal(f.last(17021),undefined);
    assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.reload()),before);
    f.repo.saveModule=original;f.call(cmd,payload);assert.equal(f.last(cmd).res,1);assert.deepEqual(f.snapshot(f.reload()),f.snapshot());
  }finally{f.db.close();}
});
