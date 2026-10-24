import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { DungeonModule, getDungeonSave, dungeonIdsOfType } from '../src/game/modules/dungeon.ts';
import { ElrModule } from '../src/game/modules/activity/kingdom.ts';
import { RgmanModule } from '../src/game/modules/rgman.ts';
import { BattleRecordsModule } from '../src/game/modules/battleRecords.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { getWallet } from '../src/game/services/wallet.ts';
import { getBag } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { encodeFrame } from '../src/net/codec.ts';

function fixture() {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const data = new GameData('data/config');
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000,
    log: { info() {}, error() {}, warn() {} }, getOnline() { return null; }, invalidateRank() {} };
  const session: any = { player: null, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const handlers = new Map<number, any>();
  for (const module of [new DungeonModule(), new ElrModule(), new RgmanModule(), new BattleRecordsModule()]) {
    module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  }
  function create(accountName: string, level = 600, zone = 1) {
    const account = repo.findOrCreateAccount({ account: accountName, zoneId: zone });
    const row = repo.createRole({ accountId: account.id, zoneId: zone, name: accountName,
      career: 0, sex: 1, realm: 0, lev: 200, gold: 1000 });
    const player = new Player(repo, row);
    player.set('hero', { heroes: [{ ...createHero(101010, 1, level, 1), lev: level, star: 1, stage: 0 }], next_id: 2, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '2': 1 } });
    getDungeonSave(player, world.now());
    session.player = player;
    return player;
  }
  const player = create('First');
  const call = (cmd: number, value: Record<string, unknown> = {}) => {
    packets.length = 0;
    handlers.get(cmd)({ cmd, data: value, world, session });
    return packets;
  };
  return { db, repo, player, world, session, call, create,
    last: (cmd: number) => packets.findLast(packet => packet.cmd === cmd)?.data };
}

test('normal stage 901 sends the same awakened enemies in preview and persisted combat', () => {
  const f = fixture();
  try {
    const save = getDungeonSave(f.player);
    for (let i = 1; i <= 900; i++) save.his[String(1010000 + i)] = { dungeon_id: 1010000 + i, count: 1, first_time: 1, is_pass_award: 1 };
    f.player.markDirty('dungeon'); f.player.flush(true);
    f.call(11302, { is_hard: 0, id: 1010901 });
    assert.equal(f.last(11302).res, 1);
    const preview = f.last(11302).enemy_index_list[0].enemy_list;
    f.call(11001, { dungeon_id: 1010901 });
    assert.equal(f.last(11001).res, 1);
    const record = f.last(14002);
    assert.deepEqual(record.role_list[1].hero_list.map((h: any) => [h.pos, h.base_id, h.wake_lev]),
      preview.map((h: any) => [h.pos, h.base_id, h.weak_lev]));
    assert.equal(record.role_list[1].hero_list.filter((h: any) => h.wake_lev === 1).length, 5);
  } finally { f.db.close(); }
});

test('normal clear records contain real battles, survive reload and select the lowest successful power per zone', () => {
  const f = fixture();
  try {
    f.call(11015, { dungeon_id: 1010001 });
    assert.equal(f.last(11015).self_record_id, 0);
    assert.equal(f.last(11015).self_fc, 0);
    f.call(11001, { dungeon_id: 1010001 });
    assert.equal(f.last(11001).res, 1);
    const record = f.last(14002);
    assert.equal(record.result, 1);
    f.call(11015, { dungeon_id: 1010001 });
    const info = f.last(11015);
    assert.ok(info.self_record_id > 0);
    assert.equal(info.minfc_role_id, f.player.rid);
    assert.deepEqual(f.repo.getBattleRecord(1, info.self_record_id)?.round_list, record.round_list);
    const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
    encodeFrame(11015, schemas[11015], info, { fillDefaults: false });
    const reloaded = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    f.session.player = reloaded;
    const before = { wallet: structuredClone(getWallet(reloaded)), bag: structuredClone(getBag(reloaded)), dungeon: structuredClone(getDungeonSave(reloaded)) };
    f.call(11303, { is_hard: 0, id: 1010001 });
    assert.equal(f.last(11303).self_record_id_list[0].record_id, info.self_record_id);
    for (let i = 0; i < 2; i++) {
      f.call(14009, { record_id: info.self_record_id });
      assert.equal(f.last(14002).record_type, 4);
      assert.deepEqual(f.last(14002).round_list, record.round_list);
    }
    assert.deepEqual({ wallet: getWallet(reloaded), bag: getBag(reloaded), dungeon: getDungeonSave(reloaded) }, before);
    const second = f.create('Second', 200);
    f.call(11015, { dungeon_id: 1010001 });
    assert.equal(f.last(11015).self_record_id, 0);
    assert.equal(f.last(11015).minfc_role_id, f.player.rid);
    f.call(11001, { dungeon_id: 1010001 });
    assert.equal(f.last(14002).result, 1);
    f.call(11022, { dungeon_id: 1010001 });
    assert.equal(f.last(11022).minfc_role_id, second.rid);
    assert.ok(f.last(11022).minfc_value < info.minfc_value);
    assert.notEqual(f.last(11022).self_record_id, info.self_record_id);
    f.create('OtherZone', 200, 2);
    f.call(11015, { dungeon_id: 1010001 });
    assert.equal(f.last(11015).minfc_role_id, 0);
    f.call(14009, { record_id: info.self_record_id });
    assert.equal(f.last(14009).res, 0);
  } finally { f.db.close(); }
});

test('failure after writing a clear index rolls back reward, attempt, progress and battle together', () => {
  const f = fixture();
  try {
    const before = { wallet: structuredClone(getWallet(f.player)), bag: structuredClone(getBag(f.player)), dungeon: structuredClone(getDungeonSave(f.player)) };
    const original = f.repo.setGlobal.bind(f.repo);
    f.repo.setGlobal = (key, value) => {
      if (key.endsWith(':minimum')) throw new Error('clear index disk failure');
      original(key, value);
    };
    f.call(11001, { dungeon_id: 1010001 });
    assert.equal(f.last(11001).res, 0);
    assert.equal(f.last(14002), undefined);
    assert.equal(f.last(17021), undefined);
    assert.deepEqual({ wallet: getWallet(f.player), bag: getBag(f.player), dungeon: getDungeonSave(f.player) }, before);
    assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n, 0);
    assert.equal(f.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM global_kv WHERE k LIKE 'battle-clear:%'")!.n, 0);
    f.repo.setGlobal = original;
    f.call(11001, { dungeon_id: 1010001 });
    assert.equal(f.last(11001).res, 1);
    const reopened = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal(getDungeonSave(reopened).his['1010001'].count, 1);
    assert.deepEqual(getWallet(reopened), getWallet(f.player));
    assert.deepEqual(getBag(reopened), getBag(f.player));
  } finally { f.db.close(); }
});

test('completed ladder cannot farm its final stage and missing stages never report success', () => {
  const f = fixture();
  try {
    const save = getDungeonSave(f.player);
    const ids = dungeonIdsOfType({ world: f.world } as any, 1);
    for (const id of ids) save.his[String(id)] = { dungeon_id: id, count: 1, first_time: 1, is_pass_award: 1 };
    f.call(11001, { dungeon_id: ids.at(-1) });
    assert.equal(f.last(11001).res, 0);
    assert.equal(f.last(14002), undefined);
    f.call(11001, { dungeon_id: 99999999 });
    assert.equal(f.last(11001).res, 0);
    f.call(11001, { dungeon_id: 0 });
    assert.equal(f.last(11001), undefined);
  } finally { f.db.close(); }
});
