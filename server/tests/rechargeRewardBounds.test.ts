import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WelfareModule } from '../src/game/modules/welfare.ts';
import { RechargeModule } from '../src/game/modules/recharge.ts';
import { getWallet, getRes } from '../src/game/services/wallet.ts';
import { BagModule } from '../src/game/modules/bag.ts';
import { addItem, countItem, getBag } from '../src/game/services/item.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const MAX=0xffffffff;
function snap(f:ReturnType<typeof fixture>){return {sql:f.db.all('SELECT * FROM role_module ORDER BY module'),state:f.state(),row:{...f.player.row},dirty:f.player.dirtyCount,unrelated:structuredClone(f.player.peek('unrelated'))};}
function failClean(f:ReturnType<typeof fixture>,cmd:number,args:any){
  const before=snap(f);assert.equal(f.call(cmd,args).res,0);assert.deepEqual(snap(f),before);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
}
for(const id of [1,2,3,4,5,6,7,8,9,10,14,15])for(const attr of [RES_ATTR.gold,RES_ATTR.money,RES_ATTR.every_day_charge]){
  test('ordinary topup '+id+' protects resource '+attr+' and preserves cash, cards, VIP and unrelated pending on overflow',()=>{
    const f=fixture();try{
      const product=f.data.record<any>('charge_data','product',id)!,gain=attr===RES_ATTR.gold?product.gold+product.gift:product.price;
      getWallet(f.player).res[attr]=MAX-gain+1;f.player.markDirty('wallet');f.player.flush(true);f.player.set('unrelated',{pending:13});
      failClean(f,12302,{reward_id:id});assert.equal(f.repo.loadModule(f.player.rid,'unrelated',undefined),undefined);
      getWallet(f.player).res[attr]=MAX-gain;f.player.markDirty('wallet');const before=f.state();
      assert.equal(f.call(12302,{reward_id:id}).res,1);assert.equal(getRes(f.player,attr),MAX);assert.deepEqual(f.reload(),f.state());
      assert.equal(f.state().recharge.total_yuan,before.recharge.total_yuan+product.price);
      assert.deepEqual(f.repo.loadModule(f.player.rid,'unrelated',undefined),{pending:13});
      failClean(f,12302,{reward_id:id});
    }finally{f.db.close();}
  });
}
for(const id of [1,2,3,4,5,6,7])test('real 17008 charge card '+id+' bulk overflow keeps source then grants exact boundary once',()=>{
  const f=fixture();try{
    const product=f.data.record<any>('charge_data','product',id)!,gain=(product.gold+product.gift)*2,card=addItem(f.player,1000+id,2);
    getWallet(f.player).res[RES_ATTR.gold]=MAX-gain+1;f.player.markDirty('wallet');f.player.flush(true);f.player.set('unrelated',{pending:17});
    const before=snap(f);f.call(17008,{id:card.id,quantity:2});assert.deepEqual(snap(f),before);assert.deepEqual(f.packets.map(p=>p.cmd),[17099]);
    getWallet(f.player).res[RES_ATTR.gold]=MAX-gain;f.player.markDirty('wallet');
    f.call(17008,{id:card.id,quantity:2});assert.equal(getRes(f.player,RES_ATTR.gold),MAX);assert.equal(countItem(f.player,1000+id),0);
    assert.equal(f.state().recharge.total_yuan,product.price*2);assert.deepEqual(f.reload(),f.state());
  }finally{f.db.close();}
});
for(const attr of [RES_ATTR.gold,RES_ATTR.coin])test('original daily first-charge award overflow in '+attr+' rolls back items and paid ledger then retries exactly once',()=>{
  const f=fixture();try{
    assert.equal(f.call(12302,{reward_id:4}).res,1);const gain=attr===RES_ATTR.gold?200:1000000;
    getWallet(f.player).res[attr]=MAX-gain+1;f.player.markDirty('wallet');f.player.flush(true);f.player.set('unrelated',{pending:21});
    failClean(f,12302,{type:3,reward_id:7});
    getWallet(f.player).res[attr]=MAX-gain;f.player.markDirty('wallet');const before=f.state();
    assert.equal(f.call(12302,{type:3,reward_id:7}).res,1);assert.equal(getRes(f.player,attr),MAX);assert.deepEqual(f.reload(),f.state());
    assert.equal(f.state().recharge.total_yuan,before.recharge.total_yuan);assert.deepEqual(f.state().welfare.chargeDays,before.welfare.chargeDays);
    failClean(f,12302,{type:3,reward_id:7});
  }finally{f.db.close();}
});
for(const id of [71,101])test('original privilege '+id+' bag overflow restores gold, full reward, expiry and quota',()=>{
  const f=fixture();try{
    const row=f.data.record<any>('privilege_data','1',id),reward=Object.values<any>(row.award).find(d=>d.label==='item');
    const item=addItem(f.player,reward.base_id,MAX-reward.num+1);f.player.flush(true);f.player.set('unrelated',{pending:22});
    const cmd=id===71?12302:31002,args=id===71?{reward_id:id}:{gift_id:id};
    failClean(f,cmd,args);getBag(f.player).items.find(i=>i.id===item.id)!.num=MAX-reward.num;f.player.markDirty('bag');
    assert.equal(f.call(cmd,args).res,1);assert.equal(countItem(f.player,reward.base_id),MAX);assert.deepEqual(f.reload(),f.state());failClean(f,cmd,args);
  }finally{f.db.close();}
});
test('original paid privilege71 coin overflow cannot commit gold debit, items or expiry',()=>{
  const f=fixture();try{
    getWallet(f.player).res[RES_ATTR.coin]=MAX-100000+1;f.player.markDirty('wallet');f.player.flush(true);f.player.set('unrelated',{pending:23});
    failClean(f,12302,{reward_id:71});getWallet(f.player).res[RES_ATTR.coin]=MAX-100000;f.player.markDirty('wallet');
    assert.equal(f.call(12302,{reward_id:71}).res,1);assert.equal(getRes(f.player,RES_ATTR.coin),MAX);assert.deepEqual(f.reload(),f.state());
  }finally{f.db.close();}
});
for(const kind of ['first','privilege'])test(kind+' reward aliases accumulate while int64 experience remains supported',()=>{
  const f=fixture();try{
    if(kind==='first')assert.equal(f.call(12302,{reward_id:1}).res,1);
    const row=kind==='first'?f.data.record<any>('charge_first_acc_data','2',1):f.data.record<any>('privilege_data','1',101);
    row.award={1:{type:'gain',label:'coin',num:1},2:{type:'gain',label:'item',base_id:4,num:1},3:{type:'gain',label:'exp',num:3}};
    getWallet(f.player).res[RES_ATTR.coin]=MAX-1;getWallet(f.player).res[RES_ATTR.exp]=MAX;f.player.markDirty('wallet');f.player.flush(true);
    const cmd=kind==='first'?12302:31002,args=kind==='first'?{type:1,reward_id:1}:{gift_id:101};failClean(f,cmd,args);
    getWallet(f.player).res[RES_ATTR.coin]=MAX-2;f.player.markDirty('wallet');
    assert.equal(f.call(cmd,args).res,1);assert.equal(getRes(f.player,RES_ATTR.coin),MAX);assert.equal(getRes(f.player,RES_ATTR.exp),MAX+3);assert.deepEqual(f.reload(),f.state());
  }finally{f.db.close();}
});
for(const kind of ['topup','card','first','privilege'])test(kind+' exact-boundary partial SQL failure restores all state then retries original award',()=>{
  const f=fixture();try{
    if(kind==='first')assert.equal(f.call(12302,{reward_id:4}).res,1);
    let cmd=12302,args:any={reward_id:1},gain=66;
    if(kind==='first'){args={type:3,reward_id:7};gain=200;}
    if(kind==='privilege'){cmd=31002;args={gift_id:101};gain=0;}
    if(kind==='card'){const card=addItem(f.player,1001,2);cmd=17008;args={id:card.id,quantity:2};gain=132;}
    getWallet(f.player).res[RES_ATTR.gold]=MAX-gain;f.player.markDirty('wallet');f.player.flush(true);f.player.set('unrelated',{pending:27});
    const before=snap(f),save=f.repo.saveModule.bind(f.repo);let writes=0;
    f.repo.saveModule=(...a)=>{save(...a);if(++writes===2)throw Error('recharge-bounds-partial-write');};
    f.call(cmd,args);assert.deepEqual(snap(f),before);assert.deepEqual(f.packets.map(p=>p.cmd),[cmd===17008?17099:cmd]);
    f.repo.saveModule=save;
    const result=f.call(cmd,args);if(cmd!==17008)assert.equal(result.res,1);
    assert.equal(getRes(f.player,RES_ATTR.gold),kind==='privilege'?MAX-980:MAX);assert.deepEqual(f.reload(),f.state());
    assert.deepEqual(f.repo.loadModule(f.player.rid,'unrelated',undefined),{pending:27});
  }finally{f.db.close();}
});

const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: 'welfare-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'WelfareProof', lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(repo, row), packets: any[] = [], handlers = new Map<number, any>();
  let now = Date.parse('2026-10-21T23:59:59+08:00') / 1000;
  const world: any = { now: () => now, deps: { ...WORLD_DEPS(data), repo }, log: { info() {}, warn() {}, error() {} } };
  const session: any = { player, world, send(cmd: number, value: any) {
    encodeFrame(cmd, schemas[cmd], value, { fillDefaults: true }); packets.push({ cmd, data: structuredClone(value) });
  } };
  new BagModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new WelfareModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new RechargeModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  getWallet(player).res[String(RES_ATTR.gold)] = 100000; player.markDirty('wallet'); getBag(player); new WelfareModule().onEnter({cmd: 0, data: {}, session, world} as any); new RechargeModule().onEnter({cmd: 0, data: {}, session, world} as any); call(30101); call(30105); call(12301); player.flush(true);
  const state = (subject = player) => Object.fromEntries(['welfare', 'wallet', 'bag', 'recharge'].map(k => [k, structuredClone(subject.get(k, () => ({})))]));
  return { db, repo, data, player, call, packets, state, world, session, enterRecharge: () => new RechargeModule().onEnter({cmd: 0, data: {}, session, world} as any), enter: () => new WelfareModule().onEnter({cmd: 0, data: {}, session, world} as any), reload: () => state(new Player(repo, repo.getRole(player.rid)!)),
    setNow: (date: string) => now = Date.parse(date) / 1000 };
}

