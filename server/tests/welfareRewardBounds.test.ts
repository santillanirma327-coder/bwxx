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
import { getBag } from '../src/game/services/item.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { monthCycle } from '../src/game/services/welfareState.ts';

const MAX = 0xffffffff;
const commands = [[30102, {}], [30103, {}], [30104, {}], [30107, {card_id:103002}],
  [30114, {fund_id:1}], [30115, {}], [30117, {gift_id:999986}],
  [30119, {gift_id:999986}], [12304, {reward_id:1}]] as const;
function ready(cmd: number) {
  const f = fixture();
  assert.equal(f.call(12302, {type:8,reward_id:81}).res, 1);
  assert.equal(f.call(12302, {type:0,reward_id:51}).res, 1);
  if ([30104,30115].includes(cmd)) assert.equal(f.call(12302,{reward_id:4}).res,1);
  const w: any = f.player.get('welfare',()=>({}));
  w.contDays=3; w.accDays=3; w.lastSignDay='2026-10-21';
  if(cmd===30102){w.lastSignDay='2026-10-20';w.contDays=2;}
  f.player.markDirty('welfare'); f.player.flush(true);
  return f;
}
function awardRow(f: ReturnType<typeof ready>, cmd: number): {row:any;key:string} {
  if(cmd===30107)return{row:f.data.records<any>('welfare_data','2').find(r=>r.month_id===103002),key:'days_award'};
  if(cmd===30114)return{row:f.data.records<any>('welfare_data','5').find(r=>r.id===1),key:'award'};
  if(cmd===12304)return{row:f.data.records<any>('charge_fund_data','2').find(r=>r.id===1),key:'award'};
  if(cmd===30115)return{row:f.data.records<any>('charge_first_acc_data','2').find(r=>r.id===7),key:'award'};
  if([30117,30119].includes(cmd))return{row:f.data.records<any>('grow_gift_data','1').find(r=>r.gift_id===999986),key:'award'};
  const cycle=monthCycle({world:f.world} as any,f.world.now());
  return{row:f.data.records<any>('welfare_data','1').find(r=>r.sign_type===(cmd===30103?101:100)&&r.day===(cmd===30102?4:3)&&cycle>=r.cycle_start&&cycle<=r.cycle_end),key:'award'};
}
function sql(f:ReturnType<typeof fixture>){return f.db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',f.player.rid);}
function failClean(f:ReturnType<typeof fixture>,cmd:number,args:unknown){
  const before=f.state(),durable=f.reload(),rows=sql(f),row=structuredClone(f.player.row);
  assert.equal(f.call(cmd,args).res,0);
  assert.deepEqual(f.packets.map(p=>p.cmd),[cmd]);
  assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),durable);
  assert.deepEqual(sql(f),rows);assert.deepEqual({...f.player.row},row);
}
for(const [cmd,args] of commands){
  for(const label of ['gold','coin'])test('welfare '+cmd+' rolls back mixed '+label+' overflow, preserves pending and retries once',()=>{
    const f=ready(cmd);try{
      const {row,key}=awardRow(f,cmd);assert.ok(row);
      row[key]={1:{type:'gain',label:'item',base_id:1002,num:2,bind:1},2:{type:'gain',label,num:200}};
      const attr=label==='gold'?RES_ATTR.gold:RES_ATTR.coin;
      getWallet(f.player).res[attr]=MAX;f.player.markDirty('wallet');f.player.flush(true);
      f.player.set('boundsUnrelated',{pending:13,metadata:{keep:true}});
      failClean(f,cmd,args);assert.equal(f.repo.loadModule(f.player.rid,'boundsUnrelated',undefined),undefined);
      getWallet(f.player).res[attr]=MAX-200;f.player.markDirty('wallet');
      // Paid growth gifts need their original upfront gold price.
      const price=[30117,30119].includes(cmd)?Number(row.present_price):0;
      if(label==='gold'&&price){getWallet(f.player).res[attr]+=price;}
      const count=getBag(f.player).items.filter(i=>i.base_id===1002).reduce((n,i)=>n+i.num,0);
      assert.equal(f.call(cmd,args).res,1);assert.equal(getRes(f.player,attr),MAX);
      assert.equal(getBag(f.player).items.filter(i=>i.base_id===1002).reduce((n,i)=>n+i.num,0),count+2);
      assert.deepEqual(f.reload(),f.state());
      assert.deepEqual(f.repo.loadModule(f.player.rid,'boundsUnrelated',undefined),{pending:13,metadata:{keep:true}});
      failClean(f,cmd,args);
    }finally{f.db.close();}
  });
  test('welfare '+cmd+' repeated direct and pseudo-item aliases are checked cumulatively',()=>{
    const f=ready(cmd);try{
      const {row,key}=awardRow(f,cmd);
      const price=[30117,30119].includes(cmd)?Number(row.present_price):0;
      row[key]={1:{type:'gain',label:'gold',num:price+1},2:{type:'gain',label:'item',base_id:2,num:1}};
      getWallet(f.player).res[RES_ATTR.gold]=MAX-1;f.player.markDirty('wallet');f.player.flush(true);
      failClean(f,cmd,args);
      getWallet(f.player).res[RES_ATTR.gold]=100000;f.player.markDirty('wallet');
      assert.equal(f.call(cmd,args).res,1);assert.equal(getRes(f.player,RES_ATTR.gold),100002);
    }finally{f.db.close();}
  });
  test('welfare '+cmd+' bag overflow rolls back resources, full reward and marker',()=>{
    const f=ready(cmd);try{
      const {row,key}=awardRow(f,cmd);row[key]={1:{type:'gain',label:'gold',num:3},2:{type:'gain',label:'item',base_id:1002,num:1}};
      const b=getBag(f.player);b.items.push({id:b.next_id++,base_id:1002,num:MAX,bind:1} as any);f.player.markDirty('bag');f.player.flush(true);
      failClean(f,cmd,args);
    }finally{f.db.close();}
  });
}
for(const cmd of [30117,30119])test('welfare '+cmd+' net debit cannot leave a changed resource above its wire bound',()=>{
  const f=ready(cmd);try{
    const {row,key}=awardRow(f,cmd);row[key]={1:{type:'gain',label:'gold',num:1}};
    row.present_price=10;
    getWallet(f.player).res[RES_ATTR.gold]=MAX+20;f.player.markDirty('wallet');f.player.flush(true);
    failClean(f,cmd,{gift_id:999986});
  }finally{f.db.close();}
});
for(const [cmd,args,gain] of [[30107,{card_id:103002},200],[30114,{fund_id:1},300],[12304,{reward_id:1},400]] as const){
  test('native welfare '+cmd+' original gold refuses one over, accepts exact uint32 and survives cold Player',()=>{
    const f=ready(cmd);try{
      getWallet(f.player).res[RES_ATTR.gold]=MAX-gain+1;f.player.markDirty('wallet');f.player.flush(true);
      failClean(f,cmd,args);
      getWallet(f.player).res[RES_ATTR.gold]=MAX-gain;f.player.markDirty('wallet');
      assert.equal(f.call(cmd,args).res,1);assert.equal(getRes(f.player,RES_ATTR.gold),MAX);
      assert.deepEqual(f.reload(),f.state());failClean(f,cmd,args);
    }finally{f.db.close();}
  });
}
test('unchanged legacy over-limit resource allows unrelated item-only original sign reward',()=>{
  const f=fixture();try{
    getWallet(f.player).res[RES_ATTR.gold]=MAX+1;f.player.markDirty('wallet');f.player.flush(true);
    assert.equal(f.call(30102).res,1);assert.equal(getRes(f.player,RES_ATTR.gold),MAX+1);assert.deepEqual(f.reload(),f.state());
  }finally{f.db.close();}
});
for(const [cmd,args] of commands){
  test('welfare '+cmd+' preserves int64 experience above uint32 and rejects unsafe integer overflow',()=>{
    const f=ready(cmd);try{
      const {row,key}=awardRow(f,cmd);row[key]={1:{type:'gain',label:'exp',num:3},2:{type:'gain',label:'item',base_id:1,num:4}};
      getWallet(f.player).res[RES_ATTR.exp]=Number.MAX_SAFE_INTEGER-6;f.player.markDirty('wallet');f.player.flush(true);
      failClean(f,cmd,args);
      getWallet(f.player).res[RES_ATTR.exp]=MAX;f.player.markDirty('wallet');
      assert.equal(f.call(cmd,args).res,1);assert.equal(getRes(f.player,RES_ATTR.exp),MAX+7);assert.deepEqual(f.reload(),f.state());
    }finally{f.db.close();}
  });
}
for(const [cmd,args,gain] of [[30107,{card_id:103002},200],[30114,{fund_id:1},300],[12304,{reward_id:1},400]] as const){
  test('welfare '+cmd+' exact-boundary original reward and unrelated pending survive partial SQL failure',()=>{
    const f=ready(cmd);try{
      getWallet(f.player).res[RES_ATTR.gold]=MAX-gain;f.player.markDirty('wallet');f.player.flush(true);
      f.player.set('boundsUnrelated',{pending:17});
      const transaction=f.repo.transaction.bind(f.repo);
      f.repo.transaction=action=>transaction(()=>{action();throw Error('bounds-partial-write');});
      failClean(f,cmd,args);assert.equal(f.repo.loadModule(f.player.rid,'boundsUnrelated',undefined),undefined);
      f.repo.transaction=transaction;
      assert.equal(f.call(cmd,args).res,1);assert.equal(getRes(f.player,RES_ATTR.gold),MAX);
      assert.deepEqual(f.reload(),f.state());assert.deepEqual(f.repo.loadModule(f.player.rid,'boundsUnrelated',undefined),{pending:17});
      failClean(f,cmd,args);
    }finally{f.db.close();}
  });
}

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
  new WelfareModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new RechargeModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  getWallet(player).res[String(RES_ATTR.gold)] = 100000; player.markDirty('wallet'); getBag(player); new WelfareModule().onEnter({cmd: 0, data: {}, session, world} as any); new RechargeModule().onEnter({cmd: 0, data: {}, session, world} as any); call(30101); call(30105); call(12301); player.flush(true);
  const state = (subject = player) => Object.fromEntries(['welfare', 'wallet', 'bag', 'recharge'].map(k => [k, structuredClone(subject.get(k, () => ({})))]));
  return { db, repo, data, player, call, packets, state, world, session, enterRecharge: () => new RechargeModule().onEnter({cmd: 0, data: {}, session, world} as any), enter: () => new WelfareModule().onEnter({cmd: 0, data: {}, session, world} as any), reload: () => state(new Player(repo, repo.getRole(player.rid)!)),
    setNow: (date: string) => now = Date.parse(date) / 1000 };
}

