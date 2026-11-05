import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { DungeonModule, getDungeonSave } from '../src/game/modules/dungeon.ts';
import { RgmanModule, getRgmanSave } from '../src/game/modules/rgman.ts';
import { getWallet, addRes } from '../src/game/services/wallet.ts';
import { getBag } from '../src/game/services/item.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function fixture() {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'economy', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Economy', career: 0, sex: 1, realm: 0, lev: 200, gold: 0 });
  const player = new Player(repo, row);
  player.updateRole({ vip_lev: 15 });
  const data = new GameData('data/config');
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000,
    log: { info() {}, error() {}, warn() {} }, getOnline() { return null; }, invalidateRank() {} };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const handlers = new Map<number, any>();
  for (const module of [new DungeonModule(), new RgmanModule()]) module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  addRes(player, RES_ATTR.gold, 10000);
  const dungeon = getDungeonSave(player, world.now());
  for (const id of [1010001, 1010010, 1010020, 1020001]) dungeon.his[String(id)] = { dungeon_id: id, count: 1, first_time: 1, is_pass_award: 0 };
  player.markDirty('dungeon');
  const hard = getRgmanSave(player, world.now());
  hard.hard_pass = 100;
  player.markDirty('rgman');
  getBag(player);
  assert.equal(player.flush(true), true);
  const snapshot = (p = player) => structuredClone({ wallet: getWallet(p), bag: getBag(p), dungeon: getDungeonSave(p), hard: getRgmanSave(p) });
  const call = (cmd: number, value: Record<string, unknown>) => {
    packets.length = 0;
    handlers.get(cmd)({ cmd, data: value, world, session });
  };
  return { db, repo, player, data, world, packets, call, snapshot, last: (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data };
}

const data=new GameData('data/config');
const otherTypes=[...new Set(data.records<any>('dungeon_data','baseConfig').map(r=>r.type))].filter(type=>type!==1);
for(const type of otherTypes)for(const cmd of [11302,11303,11306,11308])test(`normal tower ${cmd} rejects configured type${type} instead of spending tower quota on another mode`,()=>{
 const f=fixture();try{
  const row=f.data.records<any>('dungeon_data','baseConfig').find(r=>r.type===type),id=row.id;
  const save=getDungeonSave(f.player,f.world.now());save.his[String(id)]={count:1,first_time:1,is_pass_award:0};f.player.markDirty('dungeon');
  if(cmd===11308)row.pass_award={0:{type:'gain',label:'coin',num:123}};
  assert.ok(f.player.flush(true));const before=f.snapshot(),sql=f.db.all('SELECT * FROM role_module ORDER BY module');
  f.call(cmd,{is_hard:0,id});assert.equal(f.last(cmd)?.res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),sql);assert.equal(f.last(17021),undefined);
 }finally{f.db.close();}
});
for(const id of [0,1,-1,1010001.5,1011201,Infinity,NaN])for(const cmd of [11302,11303,11306,11308])test(`normal tower ${cmd} rejects invalid stage ${String(id)}`,()=>{
 const f=fixture();try{const before=f.snapshot();f.call(cmd,{is_hard:0,id});assert.equal(f.last(cmd)?.res,0);assert.deepEqual(f.snapshot(),before);}finally{f.db.close();}
});
test('valid normal preview, record, sweep and shared milestone remain durable without changing other daily quotas',()=>{
 const f=fixture();try{
  const before=f.snapshot();f.call(11302,{is_hard:0,id:1010001});assert.equal(f.last(11302).res,1);assert.ok(f.last(11302).enemy_index_list[0].enemy_list.length);
  f.call(11303,{is_hard:0,id:1010001});assert.equal(f.last(11303).res,1);assert.deepEqual(f.snapshot(),before);
  f.call(11306,{is_hard:0,id:1010001});assert.equal(f.last(11306).res,1);const after=f.snapshot();assert.equal(after.dungeon.todayPass['1'],1);assert.equal(after.dungeon.todayPass['2'],before.dungeon.todayPass['2']);
  f.call(11308,{is_hard:0,id:1010010});assert.equal(f.last(11308).res,1);assert.equal(getDungeonSave(f.player).his['1010010'].is_pass_award,1);
  f.call(11006,{dungeon_id:1010010});assert.equal(f.last(11006).res,0);assert.deepEqual(f.snapshot(new Player(f.repo,f.repo.getRole(f.player.rid)!)),f.snapshot());
 }finally{f.db.close();}
});

test('normal tower reward overflow refuses sweep and milestone without consuming quota or claim',()=>{
 const f=fixture();try{
  const row=f.data.record<any>('dungeon_data','baseConfig',1010001),save=getDungeonSave(f.player,f.world.now());
  save.his['1010001'].count=1;f.player.markDirty('dungeon');f.player.set('bag',{items:[{id:1000,base_id:1000151,num:2147483640,bind:1}],next_id:1001});assert.ok(f.player.flush(true));
  row.award={0:{type:'gain',label:'item',base_id:1000151,num:10}};const before=f.snapshot();f.call(11306,{is_hard:0,id:1010001});assert.equal(f.last(11306).res,0);assert.deepEqual(f.snapshot(),before);
  const claimRow=f.data.record<any>('dungeon_data','baseConfig',1010010);claimRow.pass_award={0:{type:'gain',label:'item',base_id:1000151,num:10}};save.his['1010010']={count:1,first_time:1,is_pass_award:0};f.player.markDirty('dungeon');f.player.flush(true);const beforeClaim=f.snapshot();f.call(11308,{is_hard:0,id:1010010});assert.equal(f.last(11308).res,0);assert.deepEqual(f.snapshot(),beforeClaim);
 }finally{f.db.close();}
});
