import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { MingzhaoModule, getMingzhaoSave } from '../src/game/modules/mingzhao.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext, weak = false) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'mz-records', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Records', lev: 220, career: 0, sex: 1, realm: 0, gold: 0 }));
  const bases = [105090, 105100, 105110, 105120, 105060, 105070, 205090, 205100, 205110, 205120, 205060, 205070];
  p.set('hero', { heroes: bases.map((base, i) => createHero(base, i + 1, weak ? 1 : 220, weak ? 1 : 9)), next_id: 13, max_num: 200, buy_count: 0 });
  const handlers = new Map<number, any>(), packets: any[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => Date.parse('2026-10-19T12:00:00+08:00') / 1000, log: { info() {}, error() {} }, invalidateRank() {} };
  const session: any = { player: p, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  new MingzhaoModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  call(11150); getMingzhaoSave(p).teams = [46, 47].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) }));
  p.markDirty('mingzhao'); p.flush(true);
  return { p, db, repo, world, call, packets, session,
    cold: () => new Player(repo, repo.getRole(p.rid)!),
    rows: () => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n };
}

test('S11155 replays the settled team without moving the next-floor navigation or any resources', t => {
  const f = fixture(t); const r = f.call(11151, { floor_id: 1001 }); assert.equal(r.is_all_win, 1);
  const before = structuredClone(getMingzhaoSave(f.p)), fruit = getByLabel(f.p, 'nether_fruit');
  assert.equal(before.curId, 1002);
  assert.equal(f.call(11155, { id: 1001, index: 1 }).res, 1);
  assert.deepEqual(getMingzhaoSave(f.p), before); assert.deepEqual(getMingzhaoSave(f.cold()), before);
  assert.equal(getByLabel(f.cold(), 'nether_fruit'), fruit);
  assert.deepEqual(f.packets.map(p => p.cmd), [11155, 14002]);
  const record = f.packets[1].data;
  assert.equal(record.type, 33); assert.ok(record.round_list.length > 0);
  assert.ok(data.record('fight_scene_data', 'fight_scene', record.scene_id));
  assert.deepEqual(record.role_list[0].hero_list.map((h: any) => h.id), [1, 2, 3, 4, 5, 6]);
});

test('arbitrary valid floors or a third encounter cannot create a fake next-stage success', t => {
  const f = fixture(t), before = structuredClone(getMingzhaoSave(f.p));
  for (const args of [{ id: 1024, index: 1 }, { id: 1001, index: 3 }, { id: 1001, index: 1.5 }]) {
    assert.equal(f.call(11155, args).res, 0); assert.deepEqual(getMingzhaoSave(f.p), before); assert.equal(f.packets.length, 1);
  }
});

test('both immutable records are durable before success and survive cold login, team edits and repeated playback', t => {
  const f = fixture(t); let acknowledged = false;
  const send = f.session.send;
  f.session.send = (cmd: number, payload: any) => {
    if (cmd === 11151 && payload.res === 1) {
      assert.equal(f.rows(), 2); assert.equal(getMingzhaoSave(f.cold()).lastBattle!.records.length, 2); acknowledged = true;
    }
    send(cmd, payload);
  };
  assert.equal(f.call(11151, { floor_id: 1001 }).res, 1); assert.ok(acknowledged);
  const before = structuredClone(getMingzhaoSave(f.p)), ids = before.lastBattle!.records;
  assert.equal(new Set(ids).size, 2);
  f.session.player = f.cold(); getMingzhaoSave(f.session.player).teams = [];
  f.repo.saveModule = () => { throw Error('replay must never save'); };
  for (const index of [2, 1, 2, 1]) {
    assert.equal(f.call(11155, { id: 1001, index }).res, 1);
    const rec = f.packets.find(p => p.cmd === 14002)!.data;
    assert.deepEqual(rec.role_list[0].hero_list.map((h: any) => h.id), index === 1 ? [1, 2, 3, 4, 5, 6] : [7, 8, 9, 10, 11, 12]);
    assert.deepEqual(rec.round_list, f.repo.getBattleRecord(1, ids[index - 1])!.round_list);
  }
  assert.deepEqual(getMingzhaoSave(f.cold()), before); assert.equal(f.rows(), 2);
});

test('a genuine defeat still persists two accurate replay records without granting a victory', t => {
  const f = fixture(t, true), before = structuredClone(getMingzhaoSave(f.p));
  assert.equal(f.call(11151, { floor_id: 1001 }).is_all_win, 0); assert.equal(f.rows(), 2);
  const cold = getMingzhaoSave(f.cold());
  assert.equal(cold.fightTimes, before.fightTimes); assert.equal(cold.curId, before.curId);
  assert.equal(cold.score, before.score); assert.equal(cold.zlExp, before.zlExp);
  for (const index of [1, 2]) {
    assert.equal(f.call(11155, { id: 1001, index }).res, 1);
    assert.equal(f.packets.find(p => p.cmd === 14002)!.data.result, 0);
  }
});

for (const phase of ['second-record', 'module-write']) test(`${phase} failure rolls back both new records, rewards and pointer while retaining the previous replay`, t => {
  const f = fixture(t); assert.equal(f.call(11151, { floor_id: 1001 }).is_all_win, 1);
  const before = structuredClone(getMingzhaoSave(f.p)), fruit = getByLabel(f.p, 'nether_fruit');
  const insert = f.repo.insertBattleRecord.bind(f.repo), write = f.repo.saveModule.bind(f.repo); let inserts = 0;
  if (phase === 'second-record') f.repo.insertBattleRecord = (...args) => { const id = insert(...args); if (++inserts === 2) throw Error('partial second record'); return id; };
  else f.repo.saveModule = (...args) => { write(...args); throw Error('partial module write after records'); };
  assert.equal(f.call(11151, { floor_id: 1002 }).res, 0); assert.deepEqual(f.packets.map(p => p.cmd), [11151]);
  assert.equal(f.rows(), 2); assert.equal(getByLabel(f.cold(), 'nether_fruit'), fruit);
  assert.deepEqual(getMingzhaoSave(f.p), before); assert.deepEqual(getMingzhaoSave(f.cold()), before);
  f.repo.insertBattleRecord = insert; f.repo.saveModule = write;
  assert.equal(f.call(11155, { id: 1001, index: 1 }).res, 1);
});

test('only the latest settled floor and its two authentic owned records may be played', t => {
  const f = fixture(t); f.call(11151, { floor_id: 1001 }); f.call(11151, { floor_id: 1002 });
  assert.equal(f.rows(), 4); assert.equal(f.call(11155, { id: 1001, index: 1 }).res, 0);
  const s = getMingzhaoSave(f.p), good = structuredClone(s.lastBattle!);
  const original = f.repo.getBattleRecord(1, good.records[0]) as any;
  for (const record of [{ ...original, type: 60 }, { ...original, mingzhao: { floorId: 1001, index: 1 } },
    { ...original, role_list: [{ ...original.role_list[0], id: f.p.rid + 1 }, original.role_list[1]] }, { ...original, round_list: [] }]) {
    s.lastBattle!.records[0] = f.repo.insertBattleRecord(1, f.p.rid, record);
    assert.equal(f.call(11155, { id: 1002, index: 1 }).res, 0); assert.deepEqual(f.packets.map(p => p.cmd), [11155]);
  }
  s.lastBattle = good;
  f.repo.getBattleRecord = () => { throw Error('unreadable record'); };
  assert.doesNotThrow(() => assert.equal(f.call(11155, { id: 1002, index: 1 }).res, 0));
  assert.deepEqual(f.packets.map(p => p.cmd), [11155]);
});
