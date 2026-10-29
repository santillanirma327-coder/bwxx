import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { ArenaModule, getArenaSave } from '../src/game/modules/arena.ts';
import { BattleRecordsModule } from '../src/game/modules/battleRecords.ts';
import { RankModule } from '../src/game/modules/rank.ts';
import { computeFightCapacity } from '../src/game/modules/role.ts';
import { getTacticsSave } from '../src/game/modules/tactics.ts';
import { World } from '../src/game/world.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { addItem, countItem } from '../src/game/services/item.ts';
import { getRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { ourUnits } from '../src/game/services/battle.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { DailyTaskModule, getDailyTaskSave } from '../src/game/modules/dailyTask.ts';
import { getRechargeSave } from '../src/game/modules/recharge.ts';

function fixture(file = ':memory:') {
  const db = new Db(file);
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'arena-proof', zoneId: 1 });
  const row = repo.listRoles(account.id, 1)[0] ?? repo.createRole({ accountId: account.id, zoneId: 1,
    name: 'ArenaProof', career: 0, sex: 1, realm: 0, lev: 8, gold: 1000 });
  const player = new Player(repo, row);
  const packets: { cmd: number; data: any }[] = [];
  const data = new GameData('data/config');
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000,
    log: { info() {}, error() {} }, invalidateRank() {} };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const handlers = new Map<number, any>();
  new ArenaModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new BattleRecordsModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new RankModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  if (!repo.listModules(player.rid).includes('hero')) {
    player.set('hero', { heroes: [createHero(101010, 1, 1, 1)], next_id: 2, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '1': 1 } });
  }
  const call = (cmd: number, value: Record<string, unknown> = {}) => {
    packets.length = 0;
    handlers.get(cmd)({ cmd, data: value, world, session });
    return packets;
  };
  const last = (cmd: number) => packets.findLast(packet => packet.cmd === cmd)?.data;
  const opponent = () => { call(14201); return last(14201).enemy_list[0]; };
  return { db, repo, player, call, last, opponent, world };
}

function addOpponent(f: ReturnType<typeof fixture>, online = false, zoneId = 1) {
  const account = f.repo.findOrCreateAccount({ account: `arena-target-${zoneId}`, zoneId });
  const row = f.repo.createRole({ accountId: account.id, zoneId, name: `Target${zoneId}`, career: 0, sex: 1, realm: 0, lev: 160, gold: 0 });
  const player = new Player(f.repo, row);
  player.set('hero', { heroes: [createHero(105060, 77, 100, 10)], next_id: 78, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '4': 77 } });
  getArenaSave(player);
  player.set('artifact', { owned: { '13020010': 1 }, equips: { '1': { id: 13020010, help_id: 0, lev: 1, star: 0, change_lev: 0 } } });
  player.flush(true);
  if (online) f.world.getOnline = (rid: number) => rid === player.rid ? { player, send() {} } : undefined;
  return player;
}

test('arena NPC challenges explicitly use competitive PvP attributes while preserving the identical ordinary stat snapshot',()=>{
  function run(bonus:number){
    const f=fixture();try{
      const original=f.world.deps.data,adapter:any=Object.create(original);
      adapter.record=(table:string,sheet:string,key:unknown)=>{
        const row=original.record(table,sheet,key);
        // Keep all ordinary stats/power identical to isolate the mode gate.
        return table==='hero_rune_data'&&sheet==='4'&&Number(key)===4?{...row,attr:{'86':bonus},power:0}:row;
      };
      f.world.deps.data=adapter;f.world.deps.config.battle={damageScale:1,critRateBase:0};
      f.player.set('rune',{runes:[],books:[4]});const foe=f.opponent();
      f.call(14202,{order:foe.order,id:foe.id});assert.equal(f.last(14202).res,1);
      const record=f.last(14002);assert.equal(record.role_list[1].type,1);
      const first=record.round_list.flatMap((r:any)=>r.skill_action_list).flatMap((a:any)=>a.skill_play_list)
        .find((p:any)=>p.self_group===1&&p.target_group===2&&p.skill_id>0);
      const damage=first.target_change_effs.filter((e:any)=>e.key===2||e.key===3).reduce((n:number,e:any)=>n-e.val,0);
      return {entry:record.role_list.map((r:any)=>r.hero_list),damage};
    }finally{f.db.close();}
  }
  const plain=run(0),boost=run(5000);assert.deepEqual(boost.entry,plain.entry);
  assert.ok(plain.damage>0);assert.ok(Math.abs(boost.damage-plain.damage*1.5)<=1,`${plain.damage}->${boost.damage}`);
});

test('rank worship rewards and marker commit together, reset at local midnight and survive reopen', () => {
  const f = fixture();
  try {
    let now = Math.floor(new Date(2026, 9, 20, 23, 59, 59).getTime() / 1000);
    f.world.now = () => now;
    f.world.rankEntries = () => [{player:f.player,fc:100,stage:10,arenaPoint:0,runningMan:1,ggzj:0}];
    const start = getRes(f.player, RES_ATTR.prestige);
    f.call(15006, { type: 3 }); assert.equal(f.last(15006).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.prestige), start + 50);
    f.call(15006, { type: 3 }); assert.equal(f.last(15006).res, 0);
    now++;
    f.call(15001, { type: 3 }); assert.equal(f.last(15001).is_worship, 0);
    f.call(15006, { type: 3 }); assert.equal(f.last(15006).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.prestige), start + 100);
    now += 8 * 3600;
    f.call(15006, { type: 3 }); assert.equal(f.last(15006).res, 0);
    const save = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { save(...args); if (args[1] === 'wallet') throw new Error('partial worship save'); };
    f.call(15006, { type: 2 }); assert.equal(f.last(15006).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.prestige), start + 100);
    const reload = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal(getRes(reload, RES_ATTR.prestige), start + 100);
    assert.deepEqual(reload.get('rankWorship', () => null), { day: '2026-10-21', types: [3] });
    f.repo.saveModule = save;
    f.call(15006, { type: 2 }); assert.equal(f.last(15006).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.prestige), start + 150);
    assert.deepEqual(new Player(f.repo, f.repo.getRole(f.player.rid)!).get('rankWorship', () => null), { day: '2026-10-21', types: [3, 2] });
  } finally { f.db.close(); }
});

test('arena panel and rankings share same-zone standings, stable ties and post-fight updates', () => {
  const f = fixture();
  try {
    const defender = addOpponent(f); addOpponent(f, false, 2);
    const runtime = new World(f.world.deps);
    runtime.onlineByRid.set(f.player.rid, { player: f.player } as any);
    f.world.rankEntries = runtime.rankEntries.bind(runtime);
    f.world.invalidateRank = runtime.invalidateRank.bind(runtime);
    f.call(14201); assert.equal(f.last(14201).pos, 1);
    f.call(15001, { type: 7, page: 1, num: 10 });
    assert.equal(f.last(15001).total, 2);
    assert.deepEqual(f.last(15001).list.map((entry: any) => entry.id), [f.player.rid, defender.rid]);
    assert.equal(f.last(15001).self_rank, 1);
    getArenaSave(f.player).point = 900; f.world.invalidateRank();
    f.call(14201); assert.equal(f.last(14201).pos, 2);
    f.call(15001, { type: 7, page: 1, num: 10 }); assert.equal(f.last(15001).self_rank, 2);
    f.world.deps.config.zoneId = 2; runtime.invalidateRank();
    assert.ok(runtime.rankEntries().every(entry => entry.player.row.zone_id === 2));
    assert.equal(runtime.rankEntries().length, 1);
  } finally { f.db.close(); }
});

test('arena legacy participation migration excludes defense victories and defeats', () => {
  const f = fixture();
  try {
    const save = getArenaSave(f.player);
    delete save.total_count;
    save.free_count = 3; save.buy_count = 0;
    save.logs = [1, 2, 3, 4, 4].map((result, i) => ({ id: i + 1, result } as any));
    f.call(14201);
    assert.equal(getArenaSave(f.player).total_count, 2);
    assert.equal(f.last(14201).total_count, 2);
  } finally { f.db.close(); }
});

test('arena discovers same-zone opponents, returns exact formation details, and settles offline defender and artifacts', () => {
  const f = fixture();
  try {
    const defender = addOpponent(f); addOpponent(f, false, 2);
    const enemy = f.opponent(); assert.equal(enemy.is_robot, 0); assert.equal(Number(enemy.id), defender.rid);
    assert.equal(f.last(14201).enemy_list.length, 3);
    f.call(12090, { order: enemy.order });
    const detail = f.last(12090); assert.equal(Number(detail.rid), defender.rid);
    assert.equal(detail.hero_list[0].base_id, 105060);
    assert.deepEqual(detail.pos_list, [{ pos: 4, id: 77 }]); assert.equal(detail.fc, enemy.fc);
    const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
    assert.ok(encodeFrame(12090, schemas[12090], detail, { fillDefaults: false }).length > 6);
    f.call(14202, { order: enemy.order, id: enemy.id });
    assert.equal(f.last(14202).res, 1);
    const record = f.last(14002); assert.equal(record.role_list[1].id, defender.rid);
    assert.equal(record.role_list[1].name, defender.name); assert.equal(record.role_list[1].hero_list[0].pos, 4);
    assert.equal(record.role_list[1].ga_list[0].base_id, 13020010);
    assert.ok(record.ga_stat.some((s: any) => s.group === 2));
    const theirs = getArenaSave(new Player(f.repo, f.repo.getRole(defender.rid)!));
    assert.equal(theirs.point, f.last(14206).t_point);
    assert.equal(theirs.logs[0].record_id, getArenaSave(f.player).logs[0].record_id);
    assert.equal(theirs.logs[0].result, record.result === 1 ? 4 : 3);
    assert.equal(theirs.total_count, 0); assert.equal(theirs.free_count, 3);
    f.call(14009, { record_id: theirs.logs[0].record_id }); assert.equal(f.last(14009).res, 1);
  } finally { f.db.close(); }
});

test('opponent discovery orders retained unsaved arena points ahead of stale SQL without replacing authority', () => {
  const f = fixture();
  try {
    const defender = addOpponent(f);
    getArenaSave(defender).point = 3000; defender.markDirty('arena'); defender.flush(true);
    for (const [index, point] of [1002, 1003, 1004].entries()) {
      const a = f.repo.findOrCreateAccount({ account: 'arena-near-' + index, zoneId: 1 });
      const p = new Player(f.repo, f.repo.createRole({ accountId: a.id, zoneId: 1, name: 'Near' + index, career: 0, sex: 1, realm: 0, lev: 8, gold: 0 }));
      p.set('hero', structuredClone(defender.read('hero'))); p.set('formation', structuredClone(defender.read('formation')));
      getArenaSave(p).point = point; p.markDirty('arena'); p.flush(true);
    }
    getArenaSave(defender).point = 1001; defender.markDirty('arena');
    const runtime = new World(f.world.deps);
    runtime.retainUnsavedPlayer(defender);
    f.world.createPlayer = runtime.createPlayer.bind(runtime);
    const enemy = f.opponent();
    assert.equal(Number(enemy.id), defender.rid);
    assert.equal(enemy.point, 1001);
    assert.equal(f.repo.loadModule<any>(defender.rid, 'arena', null).point, 3000);
    f.call(14202, { order: enemy.order, id: enemy.id });
    assert.equal(f.last(14202).res, 1);
    assert.ok([989, 1009].includes(getArenaSave(defender).point));
    assert.equal(f.repo.loadModule<any>(defender.rid, 'arena', null).point, getArenaSave(defender).point);
  } finally { f.db.close(); }
});

test('opponent discovery includes retained first arena entry while leaving unrelated missing modules absent', () => {
  const f = fixture();
  try {
    const a = f.repo.findOrCreateAccount({ account: 'arena-retained-new', zoneId: 1 });
    const p = new Player(f.repo, f.repo.createRole({ accountId: a.id, zoneId: 1, name: 'RetainedNew', career: 0, sex: 1, realm: 0, lev: 8, gold: 0 }));
    p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { 1: 1 } }); p.flush(true);
    getArenaSave(p).point = 1001; p.markDirty('arena');
    const b = f.repo.findOrCreateAccount({ account: 'arena-never-entered', zoneId: 1 });
    const absent = f.repo.createRole({ accountId: b.id, zoneId: 1, name: 'Absent', career: 0, sex: 1, realm: 0, lev: 8, gold: 0 });
    const runtime = new World(f.world.deps); runtime.retainUnsavedPlayer(p);
    f.world.createPlayer = runtime.createPlayer.bind(runtime);
    assert.equal(Number(f.opponent().id), p.rid);
    assert.equal(f.repo.loadModule(p.rid, 'arena', null), null);
    assert.equal(f.repo.loadModule(absent.rid, 'arena', null), null);
  } finally { f.db.close(); }
});

test('arena opponent FC includes fixed tactics power and agrees with hero details and role FC', () => {
  const f = fixture();
  try {
    const defender = addOpponent(f, true);
    const tactics = getTacticsSave(defender);
    const row = f.world.deps.data.records('tactics_data', 'tactics_data').find((r: any) => Number(r.power) > 0);
    assert.ok(row);
    tactics.wear['77'] = { '1': Number(row.tactics_id ?? row.id) };
    assert.ok(tactics.wear['77']['1'] > 0);
    defender.markDirty('tactics'); defender.flush(true);
    const enemy = f.opponent(); f.call(12090, { order: enemy.order });
    const detail = f.last(12090);
    assert.equal(detail.fc, detail.hero_list.reduce((sum: number, hero: any) => sum + hero.fc, 0));
    assert.equal(enemy.fc, computeFightCapacity(defender, f.world.deps.data));
  } finally { f.db.close(); }
});

test('arena uses a ticket only after free challenges and rolls both players back after a partial save', () => {
  const f = fixture();
  try {
    const defender = addOpponent(f, true);
    let pushes = 0; f.world.getOnline = (rid: number) => rid === defender.rid ? { player: defender, send() { pushes++; } } : undefined;
    const enemy = f.opponent(); f.call(12090, { order: enemy.order });
    const save = getArenaSave(f.player); save.free_count = 1;
    addItem(f.player, 1000110, 2);
    f.call(14202, { order: enemy.order, id: enemy.id }); assert.equal(f.last(14202).res, 1);
    assert.equal(countItem(f.player, 1000110), 2); assert.equal(getArenaSave(f.player).free_count, 0);
    const before = structuredClone(getArenaSave(f.player));
    const targetBefore = structuredClone(getArenaSave(defender));
    const saveModule = f.repo.saveModule.bind(f.repo); pushes = 0;
    f.repo.saveModule = (...args) => { saveModule(...args); if (args[0] === f.player.rid && args[1] === 'arena') throw new Error('after defender save'); };
    f.call(14202, { order: enemy.order, id: enemy.id });
    assert.equal(f.last(14202).res, 0); assert.equal(f.last(14002), undefined); assert.equal(pushes, 0);
    assert.equal(countItem(f.player, 1000110), 2);
    assert.deepEqual(getArenaSave(f.player), before); assert.deepEqual(getArenaSave(defender), targetBefore);
    assert.deepEqual(getArenaSave(new Player(f.repo, f.repo.getRole(defender.rid)!)), targetBefore);
    assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n, 1);
    f.repo.saveModule = saveModule;
    f.call(14202, { order: enemy.order, id: enemy.id }); assert.equal(f.last(14202).res, 1);
    assert.equal(countItem(f.player, 1000110), 1); assert.equal(getArenaSave(f.player).free_count, 0);
    assert.equal(getArenaSave(f.player).total_count, 2); assert.ok(pushes > 0);
    assert.equal(countItem(new Player(f.repo, f.repo.getRole(f.player.rid)!), 1000110), 1);
  } finally { f.db.close(); }
});

test('arena settlement uses actual battle, rejects stale opponents and rolls back record failures', () => {
  const f = fixture();
  try {
    let enemy = f.opponent();
    const before = structuredClone(getArenaSave(f.player));
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id + 999) });
    assert.equal(f.last(14202).res, 0);
    assert.deepEqual(getArenaSave(f.player), before);
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id) });
    assert.equal(f.last(14202).res, 1);
    const battle = f.last(14002);
    assert.equal(battle.type, 7);
    assert.ok(battle.round_list.length > 0);
    const save = getArenaSave(f.player);
    assert.equal(save.free_count, before.free_count - 1);
    assert.equal(save.total_count, 1);
    assert.equal(save.weekCount, 1);
    assert.equal(save.logs[0].result, battle.result === 1 ? 1 : 2);
    assert.equal(save.point, before.point + (battle.result === 1 ? 12 : -8));
    assert.equal(f.last(14206).s_point, save.point);
    assert.equal(f.last(14206).award.length, 0);
    const recordId = save.logs[0].record_id;
    const persisted = f.repo.getBattleRecord(1, recordId)!;
    assert.deepEqual(persisted.round_list, battle.round_list);
    assert.equal(f.repo.getBattleRecord(2, recordId), undefined);
    enemy = f.opponent();
    const original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = () => { throw new Error('injected link failure'); };
    const unchanged = structuredClone(getArenaSave(f.player));
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id) });
    assert.equal(f.last(14202).res, 0);
    assert.equal(f.last(14002), undefined);
    assert.deepEqual(getArenaSave(f.player), unchanged);
    assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n, 1);
    f.repo.saveModule = original;
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id) });
    assert.equal(f.last(14202).res, 1);
    assert.notEqual(getArenaSave(f.player).logs[0].record_id, recordId);
    // An empty roster is rejected before accepting a challenge.
    f.player.set('hero', { heroes: [], next_id: 2, max_num: 100, buy_count: 0 });
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id) });
    assert.equal(f.last(14202).res, 0);
  } finally { f.db.close(); }
});

test('arena challenge commits record, points, daily and VIP progress together after partial-write failure', () => {
  const f = fixture();
  try {
    let pushes = 0;
    f.world.getOnline = () => ({ world: f.world, player: f.player,
      send(cmd: number) { if (cmd === 30502) pushes++; } });
    const daily = new DailyTaskModule();
    daily.register({ on() {} });
    daily.onEnter({ world: f.world, session: f.world.getOnline() } as any);
    getRechargeSave(f.player);
    const enemy = f.opponent();
    f.player.flush(true);
    const snapshot = (p = f.player) => structuredClone({ arena: getArenaSave(p),
      daily: getDailyTaskSave(p), recharge: getRechargeSave(p) });
    const before = snapshot();
    pushes = 0;
    const saveModule = f.repo.saveModule.bind(f.repo);
    let writes = 0;
    f.repo.saveModule = (...args) => {
      saveModule(...args);
      if (++writes === 2) throw new Error('injected arena partial write');
    };
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id) });
    assert.equal(writes, 2);
    assert.equal(f.last(14202).res, 0);
    assert.equal(f.last(14206), undefined);
    assert.equal(f.last(14002), undefined);
    assert.equal(pushes, 0);
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), before);
    assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n, 0);
    f.repo.saveModule = saveModule;
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id) });
    assert.equal(f.last(14202).res, 1);
    assert.equal(getDailyTaskSave(f.player).tasks['4'].progress, 1);
    assert.equal(getRechargeSave(f.player).vip_cum!.arenaFight, 1);
    assert.equal(pushes, 1);
    assert.deepEqual(snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), snapshot());
  } finally { f.db.close(); }
});

test('arena timeout is a real loss and empty formation preserves actual hero attributes', () => {
  const f = fixture();
  try {
    const data = f.world.deps.data;
    const original = data.record.bind(data);
    data.record = (table: string, sheet: string, key: any) => {
      const row = original(table, sheet, key);
      return table === 'hero_data' && sheet === 'heroBase' && Number(key) === 101010
        ? { ...row, attr: { ...row.attr, '11': '100000000' } } : row;
    };
    const ctx: any = { world: f.world };
    const arranged = ourUnits(ctx, f.player);
    f.player.set('formation', { pos: {} });
    assert.deepEqual(ourUnits(ctx, f.player), arranged);
    const enemy = f.opponent();
    const before = structuredClone(getArenaSave(f.player));
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id) });
    const record = f.last(14002);
    assert.equal(f.last(14202).res, 1);
    assert.equal(record.result, 0);
    assert.equal(record.round_list.length, record.max_round);
    assert.equal(getArenaSave(f.player).point, before.point - 8);
    assert.equal(getArenaSave(f.player).logs[0].result, 2);
    assert.equal(getArenaSave(f.player).free_count, before.free_count - 1);
  } finally { f.db.close(); }
});

test('arena battle, result and recorded statistics encode every required wire field', () => {
  const f = fixture();
  try {
    const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
    const enemy = f.opponent();
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id) });
    for (const cmd of [14201, 14202, 14206, 14002]) {
      assert.ok(encodeFrame(cmd, schemas[cmd], f.last(cmd), { fillDefaults: false }).length > 6);
    }
    f.call(14013, { record_id: BigInt(getArenaSave(f.player).logs[0].record_id) });
    for (const cmd of [14013, 14014]) {
      assert.ok(encodeFrame(cmd, schemas[cmd], f.last(cmd), { fillDefaults: false }).length > 6);
    }
  } finally { f.db.close(); }
});

test('replay and statistics survive database reopen without consuming resources or replaying settlement', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-record-'));
  const file = path.join(directory, 'test.db');
  let f = fixture(file);
  try {
    const enemy = f.opponent();
    f.call(14202, { order: enemy.order, id: BigInt(enemy.id) });
    const recordId = getArenaSave(f.player).logs[0].record_id;
    assert.equal(f.player.flush(true), true);
    const state = structuredClone(getArenaSave(f.player));
    f.db.close();
    f = fixture(file);
    const gold = getRes(f.player, RES_ATTR.gold);
    for (let i = 0; i < 2; i++) {
      f.call(14009, { record_id: BigInt(recordId) });
      assert.equal(f.last(14009).res, 1);
      assert.equal(f.last(14002).record_type, 5);
      assert.equal(f.last(14206), undefined);
      f.call(14013, { record_id: BigInt(recordId) });
      assert.equal(f.last(14013).res, 1);
      assert.equal(f.last(14014).record_id, recordId);
      assert.equal(f.last(14002), undefined);
      assert.deepEqual(getArenaSave(f.player), state);
      assert.equal(getRes(f.player, RES_ATTR.gold), gold);
    }
    for (const id of [-1, 0, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1, 999999]) {
      f.call(14009, { record_id: id });
      assert.equal(f.last(14009).res, 0);
      assert.equal(f.last(14002), undefined);
    }
  } finally { f.db.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});

test('14205 claims configured participation rewards once and never creates free challenges', () => {
  const f = fixture();
  try {
    f.opponent();
    const save = getArenaSave(f.player);
    const free = save.free_count;
    f.call(14205, { num: 10 });
    assert.equal(f.last(14205).res, 0);
    assert.equal(save.free_count, free);
    /**
     * ★ 2026-10-29 口径变更：擂台宝箱按**本赛季（周）**累计次数判定，
     * 权威字段从 `total_count`（终身累计）改成 `weekCount`；
     * 已领记录从 `claimed_targets`（永不重置）改成 `targetTaken`（跨周清空）。
     * 依据：客户端帮助文案「每 7 天为一个赛季」+ `upChnlgeNums()` 显示「本周挑战」。
     * **行为意图不变**：达到档位可领一次、领过后显示已领、次数不足不能领。
     */
    save.weekCount = 10;
    save.total_count = 10;
    const before = countItem(f.player, 1000160);
    f.call(14201);
    assert.equal(f.last(14201).target_awards.find((x: any) => x.num === 10).status, 2);
    f.call(14205, { num: 10 });
    assert.equal(f.last(14205).res, 1);
    assert.equal(countItem(f.player, 1000160), before + 5);
    assert.equal(save.free_count, free);
    f.call(14205, { num: 10 });
    assert.equal(f.last(14205).res, 0);
    assert.equal(countItem(f.player, 1000160), before + 5);
    f.call(14201);
    assert.equal(f.last(14201).target_awards.find((x: any) => x.num === 10).status, 1);
    f.call(14208);
    assert.equal(save.log_read_st, 1);
    f.world.now = () => 1800000000 + 86400;
    save.free_count = 0;
    f.call(14201);
    assert.equal(save.free_count, 3);
    assert.equal(save.weekCount, 10);
    assert.deepEqual(save.targetTaken, [10]);
  } finally { f.db.close(); }
});

test('arena resets at Shanghai midnight, migrates old UTC markers without duplicate refills, and never resets at 08:00', () => {
  const f = fixture();
  const at = (value: string) => { f.world.now = () => Date.parse(value) / 1000; };
  try {
    at('2026-10-19T23:59:59+08:00'); f.opponent();
    let save = getArenaSave(f.player);
    save.free_count = 0; save.total_count = 20; save.claimed_targets = [10];
    at('2026-10-20T00:00:00+08:00'); f.call(14201);
    assert.equal(save.free_count, 3); assert.equal(save.day, '2026-10-20');
    save.free_count = 1;
    at('2026-10-20T08:00:00+08:00'); f.call(14201);
    assert.equal(save.free_count, 1); assert.equal(save.total_count, 20);
    assert.deepEqual(save.claimed_targets, [10]);
    save.day = Math.floor(f.world.now() / 86400); save.free_count = 0;
    f.call(14201); assert.equal(save.free_count, 0); assert.equal(save.day, '2026-10-20');
    f.player.flush(true);
    const loaded = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal(getArenaSave(loaded).day, '2026-10-20');
    at('2026-10-21T00:00:00+08:00'); f.call(14201);
    assert.equal(save.free_count, 3);
  } finally { f.db.close(); }
});

test('reward and claim marker roll back together on disk failure and survive reopen on success', () => {
  const f = fixture();
  try {
    f.opponent();
    /** ★ 赛季口径：宝箱按 `weekCount` 判定（`targetTaken` 记已领） */
    const arenaSave0 = getArenaSave(f.player);
    arenaSave0.weekCount = 10;
    arenaSave0.total_count = 10;
    f.player.markDirty('arena');
    const before = countItem(f.player, 1000160);
    const original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, module, value) => {
      if (module === 'bag') throw new Error('disk failed after claim marker');
      original(rid, module, value);
    };
    f.call(14205, { num: 10 });
    assert.equal(f.last(14205).res, 0);
    assert.equal(countItem(f.player, 1000160), before);
    assert.equal(getArenaSave(f.player).targetTaken?.includes(10) ?? false, false);
    assert.equal(f.repo.loadModule<any>(f.player.rid, 'arena', null), null);
    f.repo.saveModule = original;
    f.call(14205, { num: 10 });
    assert.equal(f.last(14205).res, 1);
    const reopened = new Player(f.repo, { ...f.player.row });
    assert.equal(countItem(reopened, 1000160), before + 5);
    assert.deepEqual(getArenaSave(reopened).targetTaken, [10]);
  } finally { f.db.close(); }
});
