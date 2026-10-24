import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RgmanModule, getRgmanSave } from '../src/game/modules/rgman.ts';
import { BattleRecordsModule } from '../src/game/modules/battleRecords.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { getRes } from '../src/game/services/wallet.ts';
import { countItem } from '../src/game/services/item.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { encodeFrame } from '../src/net/codec.ts';

function fixture(levels = [600, 600]) {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'hard-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1,
    name: 'HardProof', career: 0, sex: 1, realm: 0, lev: 30, gold: 1000 });
  let player = new Player(repo, row);
  player.set('hero', { heroes: levels.map((lev, i) => ({ ...createHero(101010, i + 1, 1, lev),
    lev, star: lev > 1 ? 15 : 1, stage: lev > 1 ? 6 : 0 })), next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '6': 1 }, bySign: { '44': { '4': 2 } } });
  const packets: { cmd: number; data: any }[] = [];
  const data = new GameData('data/config');
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000,
    log: { info() {}, error() {} }, getOnline() { return null; } };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const handlers = new Map<number, any>();
  new RgmanModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new BattleRecordsModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, value: Record<string, unknown> = {}) => {
    packets.length = 0;
    handlers.get(cmd)({ cmd, data: value, world, session });
    return packets;
  };
  const last = (cmd: number) => packets.findLast(packet => packet.cmd === cmd)?.data;
  const teamList = [44, 45].map((type, i) => ({ type, pos_list: [{ pos: i + 2, id: i + 1 }] }));
  call(11309, { list: teamList });
  assert.equal(last(11309).res, 1);
  return { db, repo, player, call, last, world, teamList,
    reopen() { player = new Player(repo, repo.getRole(row.rid)!); session.player = player; return player; } };
}

test('hard stage 901 translates native weak_lev previews into both awakened battle teams', () => {
  const f = fixture();
  try {
    getRgmanSave(f.player).hard_pass = 900; f.player.markDirty('rgman'); f.player.flush(true);
    f.call(11302, { is_hard: 1, id: 901 });
    assert.equal(f.last(11302).res, 1);
    const preview = f.last(11302).enemy_index_list;
    assert.equal(preview.length, 2);
    f.call(11304, { id: 901 }); assert.equal(f.last(11304).res, 1);
    const ids = getRgmanSave(f.player).battle!.record_ids; assert.equal(ids.length, 2);
    for (const [i, id] of ids.entries()) {
      const record: any = f.repo.getBattleRecord(1, id); assert.ok(record);
      const enemies = record.role_list[1].hero_list;
      assert.deepEqual(enemies.map((h: any) => [h.pos, h.base_id, h.wake_lev]),
        preview[i].enemy_list.map((h: any) => [h.pos, h.base_id, h.weak_lev]));
      assert.equal(enemies.filter((h: any) => h.wake_lev === 1).length, 5);
    }
  } finally { f.db.close(); }
});

test('hard tower settles two actual teams and replays persisted battles without awarding twice', () => {
  const f = fixture();
  try {
    const formation = structuredClone(f.player.peek('formation'));
    const before = structuredClone(getRgmanSave(f.player));
    f.call(11304, { id: 1 });
    const result = f.last(11304);
    assert.equal(result.res, 1);
    assert.equal(result.is_all_win, 1);
    assert.equal(result.index_list.length, 2);
    assert.ok(result.reward.length > 0);
    assert.equal(countItem(f.player, 1000151), 110);
    const save = getRgmanSave(f.player);
    const ids = save.battle!.record_ids;
    assert.equal(new Set(ids).size, 2);
    assert.equal(save.hard_pass, 1);
    assert.equal(save.free_used, before.free_used);
    const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
    encodeFrame(11304, schemas[11304], result, { fillDefaults: false });
    for (let i = 0; i < 2; i++) {
      const record = f.repo.getBattleRecord(1, ids[i])!;
      assert.equal(record.type, 32);
      assert.equal(record.result, result.index_list[i].is_win);
      assert.deepEqual(record.hero_stat, result.index_list[i].hero_stat);
      assert.deepEqual((record.role_list as any)[0].hero_list.map((h: any) => [h.id, h.pos]), [[i + 1, i + 2]]);
      assert.equal((record.role_list as any)[1].hero_list.length, 6);
      assert.ok((record.round_list as any[]).length > 0);
      assert.ok((record.hero_stat as any[]).some(h => Number(h.total_dmg) > 0));
      encodeFrame(14002, schemas[14002], record, { fillDefaults: false });
    }
    assert.deepEqual(f.player.peek('formation'), formation);
    const reopened = f.reopen();
    const coin = getRes(reopened, RES_ATTR.coin);
    const progress = structuredClone(getRgmanSave(reopened));
    f.call(11304, { id: 1 });
    assert.equal(f.last(11304).res, 0);
    f.call(11305, { id: 1, index: 2 });
    assert.equal(f.last(11305).res, 0);
    for (const index of [1, 2]) {
      f.call(11305, { id: 1, index });
      assert.equal(f.last(11305).res, 1);
      assert.equal(f.last(14002).result, 1);
      f.call(11305, { id: 1, index });
      assert.equal(f.last(11305).res, 1);
      assert.equal(f.last(14002), undefined);
      f.call(11312, { id: 1, index });
      assert.equal(f.last(11312).res, 1);
      assert.equal(f.last(14002).record_type, 16);
    }
    f.call(11303, { is_hard: 1, id: 1 });
    assert.deepEqual(f.last(11303).self_record_id_list.map((r: any) => r.record_id), ids);
    assert.ok(f.last(11303).self_fc > 0);
    encodeFrame(11303, schemas[11303], f.last(11303), { fillDefaults: false });
    f.call(14009, { record_id: ids[0] });
    assert.equal(f.last(14002).record_type, 16);
    assert.equal(getRes(reopened, RES_ATTR.coin), coin);
    assert.equal(countItem(reopened, 1000151), 110);
    assert.equal(getRgmanSave(reopened).hard_pass, progress.hard_pass);
    assert.equal(getRgmanSave(reopened).free_used, progress.free_used);
    for (const index of [0, -1, 3, 1.5, NaN]) {
      f.call(11312, { id: 1, index });
      assert.equal(f.last(11312).res, 0);
      assert.equal(f.last(14002), undefined);
    }
  } finally { f.db.close(); }
});

test('one win and one loss never clear a hard stage or grant a clear reward', () => {
  const f = fixture([600, 1]);
  try {
    const coin = getRes(f.player, RES_ATTR.coin);
    const gold = getRes(f.player, RES_ATTR.gold);
    f.call(11304, { id: 1 });
    const result = f.last(11304);
    assert.equal(result.res, 1);
    assert.deepEqual(result.index_list.map((x: any) => x.is_win), [1, 0]);
    assert.equal(result.is_all_win, 0);
    assert.deepEqual(result.reward, []);
    assert.equal(getRgmanSave(f.player).hard_pass, 0);
    assert.equal(getRes(f.player, RES_ATTR.coin), coin);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold);
    assert.equal(countItem(f.player, 1000151), 0);
    assert.equal(getRgmanSave(f.reopen()).hard_pass, 0);
    f.call(11312, { id: 1, index: 2 });
    assert.equal(f.last(14002).result, 0);
  } finally { f.db.close(); }
});

test('failed hard settlement rolls back both records, resources and progress, then can retry', () => {
  const f = fixture();
  try {
    getRes(f.player, RES_ATTR.coin);
    const before = structuredClone(getRgmanSave(f.player));
    const save = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, module, value) => {
      if (module === 'rgman') throw new Error('injected hard settlement failure');
      save(rid, module, value);
    };
    f.call(11304, { id: 1 });
    assert.equal(f.last(11304).res, 0);
    assert.equal(f.last(14002), undefined);
    assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n, 0);
    assert.deepEqual(getRgmanSave(f.player), before);
    assert.equal(getRes(f.player, RES_ATTR.coin), 0);
    f.repo.saveModule = save;
    f.call(11304, { id: 1 });
    assert.equal(f.last(11304).is_all_win, 1);
    assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n, 2);
    assert.equal(countItem(f.reopen(), 1000151), 110);
  } finally { f.db.close(); }
});

test('invalid double-team formations preserve both teams and empty teams cannot challenge', () => {
  const f = fixture();
  try {
    const before = structuredClone(getRgmanSave(f.player).emb);
    for (const list of [null, {}, [], [null], [{ type: 44, pos_list: {} }],
      [{ type: 44, pos_list: [{ pos: 0, id: 1 }] }],
      [{ type: 44, pos_list: [{ pos: 2, id: 1 }, { pos: 2, id: 2 }] }],
      [{ type: 44, pos_list: [{ pos: 2, id: 2 }] }],
      [{ type: 44, pos_list: [{ pos: 2, id: 999 }] }],
      [{ type: 44, pos_list: [] }, { type: 44, pos_list: [] }]]) {
      f.call(11309, { list });
      assert.equal(f.last(11309).res, 0);
      assert.deepEqual(getRgmanSave(f.player).emb, before);
    }
    f.call(11309, { list: [{ type: 44, pos_list: [] }] });
    assert.equal(f.last(11309).res, 1);
    f.call(11304, { id: 1 });
    assert.equal(f.last(11304).res, 0);
    assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n, 0);
  } finally { f.db.close(); }
});
