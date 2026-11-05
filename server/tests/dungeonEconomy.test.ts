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
  return { db, repo, player, data, packets, call, snapshot, last: (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data };
}

for (const scenario of [
  { name: 'daily purchase', cmd: 11007, value: { dungeon_type: 2, dungeon_id: 1020001, type: 0 } },
  { name: 'normal tower purchase', cmd: 11307, value: { is_hard: 0, buy_type: 0 } },
  { name: 'hard tower purchase', cmd: 11307, value: { is_hard: 1, buy_type: 0 } },
  { name: 'daily sweep', cmd: 11005, value: { dungeon_id: 1020001 } },
  { name: 'normal tower sweep', cmd: 11306, value: { is_hard: 0, id: 1010001 } },
  { name: 'hard tower sweep', cmd: 11306, value: { is_hard: 1, id: 1 } },
  { name: 'daily milestone', cmd: 11006, value: { dungeon_id: 1010010 }, duplicate: { cmd: 11308, value: { is_hard: 0, id: 1010010 } } },
  { name: 'normal tower milestone', cmd: 11308, value: { is_hard: 0, id: 1010020 }, duplicate: { cmd: 11006, value: { dungeon_id: 1010020 } } },
  { name: 'hard tower milestone', cmd: 11308, value: { is_hard: 1, id: 20 }, duplicate: { cmd: 11308, value: { is_hard: 1, id: 20 } } },
]) {
  test(`${scenario.name}: partial database failure rolls back all state; retry is durable`, () => {
    const f = fixture();
    try {
      const before = f.snapshot();
      const save = f.repo.saveModule.bind(f.repo);
      let writes = 0;
      f.repo.saveModule = (rid, module, value) => {
        save(rid, module, value);
        if (++writes === 2) throw new Error('injected failure after partial write');
      };
      f.call(scenario.cmd, scenario.value);
      assert.equal(writes, 2, 'must exercise partial writes, not fail an entry condition');
      assert.equal(f.last(scenario.cmd).res, 0);
      assert.equal(f.last(17021), undefined, 'failed operation cannot show awarded resources');
      assert.deepEqual(f.snapshot(), before);
      assert.deepEqual(f.snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), before);
      f.repo.saveModule = save;
      f.call(scenario.cmd, scenario.value);
      assert.equal(f.last(scenario.cmd).res, 1);
      const after = f.snapshot();
      assert.notDeepEqual(after, before);
      const reloaded = new Player(f.repo, f.repo.getRole(f.player.rid)!);
      assert.deepEqual(f.snapshot(reloaded), after, 'success must persist without waiting for flush');
      if (scenario.duplicate) {
        f.call(scenario.duplicate.cmd, scenario.duplicate.value);
        assert.equal(f.last(scenario.duplicate.cmd).res, 0);
        assert.equal(f.last(17021), undefined);
        assert.deepEqual(f.snapshot(), after);
      }
    } finally { f.db.close(); }
  });
}
