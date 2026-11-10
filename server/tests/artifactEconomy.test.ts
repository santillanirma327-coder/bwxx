import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { ArtifactModule, getArtifactSave, artifactProgressOf, artifactCountOf, artifactAttrOf, artifactStatsOf } from '../src/game/modules/artifact.ts';
import { BagModule, StorageType } from '../src/game/modules/bag.ts';
import { addItem, countItem } from '../src/game/services/item.ts';
import { addByLabel, getByLabel } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function fixture() {
  const db = new Db(':memory:'); const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'artifact-economy', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Artifact', career: 0, sex: 1, realm: 0, lev: 160, gold: 0 });
  const player = new Player(repo, row, () => 1800000000); const data = new GameData('data/config');
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, log: { info() {}, warn() {}, error() {} } };
  const session: any = { world, player, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  world.getOnline = () => session;
  const handlers = new Map<number, any>(); new ArtifactModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const save = getArtifactSave(player); save.owned = { '13020010': 1, '13020020': 1 };
  save.equips = { '1': { id: 13020010, help_id: 0, lev: 8, star: 2 } };
  player.markDirty('artifact'); addByLabel(player, 'knife_stone', 100000); player.flush(true);
  const call = (cmd: number, payload: any = {}) => {
    packets.length = 0; handlers.get(cmd)({ data: payload, world, session });
    return packets.findLast(p => p.cmd === cmd)?.data;
  };
  const snapshot = () => structuredClone(getArtifactSave(player));
  const reload = () => structuredClone(getArtifactSave(new Player(repo, repo.getRole(player.rid)!)));
  return { db, repo, player, data, packets, call, snapshot, reload };
}

test('artifact progress survives help changes, replacement, movement, unequip and storage reload', () => {
  const f = fixture(); try {
    assert.equal(f.call(31311, { pos: 1, id: 13020020 }).res, 0);
    assert.equal(f.snapshot().equips!['1'].lev, 8);
    assert.equal(f.call(31307, { pos: 1, id: 13020020 }).res, 1);
    assert.equal(f.call(31307, { pos: 6, id: 13020010 }).res, 1);
    assert.deepEqual(artifactProgressOf(f.snapshot(), 13020010), { lev: 8, star: 2 });
    assert.equal(f.call(31309, { id: 13020010 }).res, 1);
    assert.equal(f.call(31307, { pos: 2, id: 13020010 }).res, 1);
    assert.equal(f.reload().equips!['2'].lev, 8); assert.equal(f.reload().equips!['2'].star, 2);
    assert.deepEqual(f.reload(), f.snapshot());
    f.call(31301); assert.equal(f.packets.find(p => p.cmd === 31301)!.data.list.length, 6);
  } finally { f.db.close(); }
});

test('artifact upgrades reject malformed levels and atomically persist both payment and progress', () => {
  const f = fixture(); try {
    const before = f.snapshot(); const stones = getByLabel(f.player, 'knife_stone');
    for (const to_lev of [8, 8.5, -1, NaN, Infinity, 201]) {
      assert.equal(f.call(31303, { id: 13020010, to_lev }).res, 0);
      assert.deepEqual(f.snapshot(), before); assert.equal(getByLabel(f.player, 'knife_stone'), stones);
    }
    const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected failure'); };
    assert.equal(f.call(31303, { id: 13020010, to_lev: 9 }).res, 0);
    assert.equal(writes, 2); assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.reload(), before);
    assert.equal(getByLabel(f.player, 'knife_stone'), stones); assert.equal(f.packets.some(p => p.cmd === 12011), false);
    f.repo.saveModule = persist;
    assert.equal(f.call(31303, { id: 13020010, to_lev: 9 }).res, 1);
    assert.equal(getByLabel(f.player, 'knife_stone'), stones - 1600);
    assert.equal(f.reload().progress!['13020010'].lev, 9);
  } finally { f.db.close(); }
});

test('native artifact warehouse uses storage four and publishes current progress before a star-up response', () => {
  const f = fixture(); try {
    assert.equal(StorageType.backpack, 2); assert.equal(StorageType.godAnimal, 4);
    const save = getArtifactSave(f.player); save.owned['13020010'] = 4;
    addItem(f.player, 13020010, 4); addItem(f.player, 1000260, 100); f.player.markDirty('artifact'); f.player.flush(true);
    assert.equal(artifactCountOf(f.player, 13020010), 4);
    const warehouse: any = new BagModule().payload(f.player, 4);
    const primary = warehouse.items.find((i: any) => i.id === 13020010);
    const spare = warehouse.items.find((i: any) => i.id !== 13020010 && i.base_id === 13020010);
    assert.equal(primary.quantity, 1); assert.equal(primary.exattr.find((e: any) => e.type === 6).value, 2);
    assert.equal(spare.quantity, 3); assert.equal(spare.exattr.find((e: any) => e.type === 5).value, 1);
    assert.equal(spare.exattr.find((e: any) => e.type === 6).value, 0);
    assert.equal(f.call(31304, { id: 13020010 }).res, 1);
    assert.equal(artifactCountOf(f.player, 13020010), 2); assert.equal(countItem(f.player, 13020010), 2);
    assert.equal(countItem(f.player, 1000260), 60); assert.equal(f.reload().progress!['13020010'].star, 3);
    const update = f.packets.findIndex(p => p.cmd === 17000 && p.data.storagetype === 4);
    const response = f.packets.findIndex(p => p.cmd === 31304);
    assert.ok(update >= 0 && update < response);
    assert.equal(f.packets[update].data.items.find((i: any) => i.id === 13020010).exattr.find((e: any) => e.type === 6).value, 3);
    assert.equal(f.call(31304, { id: 13020010 }).res, 0);
    addItem(f.player, 13020010, 2);
    assert.equal(artifactCountOf(f.player, 13020010), 4);
  } finally { f.db.close(); }
});

test('artifact star-up rolls back payment, duplicate copies and progress together on storage failure', () => {
  const f = fixture(); try {
    const save = getArtifactSave(f.player); save.owned['13020010'] = 4;
    addItem(f.player, 1000260, 100); f.player.markDirty('artifact'); f.player.flush(true);
    const before = f.snapshot(); const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected star failure'); };
    assert.equal(f.call(31304, { id: 13020010 }).res, 0);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.reload(), before);
    assert.equal(countItem(f.player, 1000260), 100);
    assert.equal(f.packets.some(p => p.cmd === 17000 || p.cmd === 12011), false);
  } finally { f.db.close(); }
});

test('unequipped relics can upgrade, and bag-only relic rewards can be equipped without being duplicated', () => {
  const f = fixture(); try {
    assert.equal(f.call(31309, { id: 13020010 }).res, 1);
    assert.equal(f.call(31303, { id: 13020010, to_lev: 9 }).res, 1);
    assert.equal(f.reload().progress!['13020010'].lev, 9);
    assert.equal(f.call(31303, { id: 13020010, to_lev: 0 }).res, 1);
    assert.equal(f.reload().progress!['13020010'].lev, 10);
    addItem(f.player, 13030010, 2);
    assert.equal(f.call(31307, { id: 13030010, pos: 3 }).res, 1);
    assert.equal(artifactCountOf(f.player, 13030010), 2);
    assert.equal(f.call(31309, { id: 13030010 }).res, 1);
    assert.equal(artifactCountOf(f.player, 13030010), 2);
  } finally { f.db.close(); }
});

test('purple artifact combination consumes the documented thirty pieces and rejects malformed counts', () => {
  const f = fixture(); try {
    addItem(f.player, 14030010, 60); f.player.flush(true);
    for (const num of [0, -1, .5, NaN, Infinity]) {
      assert.equal(f.call(17055, { pieces_bid: 14030010, num }).res, 0);
      assert.equal(countItem(f.player, 14030010), 60);
    }
    assert.equal(f.call(17055, { pieces_bid: 14030010, num: 1 }).res, 1);
    assert.equal(countItem(f.player, 14030010), 30);
    assert.equal(artifactCountOf(f.player, 13030010), 1);
    assert.equal(f.call(17055, { pieces_bid: 14030010, num: 1 }).res, 1);
    assert.equal(countItem(f.player, 14030010), 0);
    assert.equal(artifactCountOf(f.player, 13030010), 2);
    assert.equal(f.reload().owned['13030010'], 2);
    assert.equal(f.call(17055, { pieces_bid: 14030010, num: 1 }).res, 0);
  } finally { f.db.close(); }
});

test('artifact combination never commits a partial fragment spend on storage failure', () => {
  const f = fixture(); try {
    addItem(f.player, 14030010, 30); f.player.flush(true);
    const before = f.snapshot(); const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected combine failure'); };
    assert.equal(f.call(17055, { pieces_bid: 14030010, num: 1 }).res, 0);
    assert.equal(countItem(f.player, 14030010), 30); assert.equal(artifactCountOf(f.player, 13030010), 0);
    assert.deepEqual(f.reload(), before);
    assert.equal(f.packets.some(p => p.cmd === 17021 || p.cmd === 17000), false);
  } finally { f.db.close(); }
});

test('artifact search rejects fractional counts and prevents a ten-draw crossing its daily paid limit', () => {
  const f = fixture(); try {
    f.call(31401);
    const save = getArtifactSave(f.player); save.free_used = 3; save.buy_used = 1; f.player.markDirty('artifact'); f.player.flush(true);
    const before = f.snapshot();
    for (const times of [0, -1, 2, 1.5, NaN, Infinity]) assert.equal(f.call(31402, { type: 1, times }).res, 0);
    assert.equal(f.call(31402, { type: 1, times: 10 }).res, 0);
    assert.deepEqual(f.snapshot(), before);
  } finally { f.db.close(); }
});

test('artifact search rolls back compass payment, random sequence and rewards on failed persistence', () => {
  const f = fixture(); try {
    f.call(31401); const save = getArtifactSave(f.player); save.free_used = 3;
    addItem(f.player, 1000240, 1); f.player.markDirty('artifact'); f.player.flush(true);
    const before = f.snapshot(); const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected draw failure'); };
    assert.equal(f.call(31402, { type: 1, times: 1 }).res, 0);
    assert.equal(countItem(f.player, 1000240), 1); assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.packets.some(p => p.cmd === 17021), false);
    f.repo.saveModule = persist;
    assert.equal(f.call(31402, { type: 1, times: 1 }).res, 1);
    assert.equal(countItem(f.player, 1000240), 0); assert.ok(f.reload().total_draws > before.total_draws);
  } finally { f.db.close(); }
});

test('artifact reset returns exactly the configured training materials and invested copies as fragments once', () => {
  const f = fixture(); try {
    const save = getArtifactSave(f.player); save.equips!['1'] = { id: 13020010, help_id: 0, lev: 1, star: 0 };
    save.owned['13020010'] = 4; addItem(f.player, 1000260, 100); addByLabel(f.player, 'gold', 1000);
    f.player.markDirty('artifact'); f.player.flush(true);
    const stones = getByLabel(f.player, 'knife_stone');
    assert.equal(f.call(31303, { id: 13020010, to_lev: 3 }).res, 1);
    assert.equal(getByLabel(f.player, 'knife_stone'), stones - 600);
    assert.equal(f.call(31304, { id: 13020010 }).res, 1);
    assert.equal(f.call(31304, { id: 13020010 }).res, 1);
    assert.equal(countItem(f.player, 1000260), 70);
    assert.equal(f.call(31309, { id: 13020010 }).res, 1);
    assert.equal(f.call(31306, { id: 13020010 }).res, 1);
    assert.equal(getByLabel(f.player, 'knife_stone'), stones); assert.equal(countItem(f.player, 1000260), 100);
    assert.equal(countItem(f.player, 14020010), 80); assert.equal(artifactCountOf(f.player, 13020010), 0);
    assert.equal(getByLabel(f.player, 'gold'), 500);
    assert.equal(f.reload().equips!['1'].id, 0); assert.equal(f.reload().progress!['13020010'], undefined);
    assert.equal(f.call(31306, { id: 13020010 }).res, 0); assert.equal(getByLabel(f.player, 'gold'), 500);
    assert.equal(countItem(f.player, 14020010), 80);
  } finally { f.db.close(); }
});

test('artifact reset rejects insufficient gold and rolls back fee, removal, formation and refund on save failure', () => {
  const f = fixture(); try {
    assert.equal(f.call(31309, { id: 13020010 }).res, 1);
    assert.equal(f.call(31306, { id: 13020010 }).res, 0);
    addByLabel(f.player, 'gold', 1000); f.player.flush(true); const before = f.snapshot();
    const stones = getByLabel(f.player, 'knife_stone'); const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected reset failure'); };
    assert.equal(f.call(31306, { id: 13020010 }).res, 0);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.reload(), before);
    assert.equal(getByLabel(f.player, 'gold'), 1000); assert.equal(getByLabel(f.player, 'knife_stone'), stones);
    assert.equal(countItem(f.player, 14020010), 0); assert.equal(f.packets.some(p => p.cmd === 17021), false);
  } finally { f.db.close(); }
});

test('artifact slots use six configured unlock levels and reject fractional positions', () => {
  const f = fixture(); try {
    f.player.row.lev = 139;
    for (const pos of [0, 1.5, 5, 6, 7]) assert.equal(f.call(31307, { pos, id: 13020010 }).res, 0);
    assert.equal(f.call(31307, { pos: 4, id: 13020010 }).res, 1);
    f.player.row.lev = 159; assert.equal(f.call(31307, { pos: 6, id: 13020010 }).res, 0);
    f.player.row.lev = 160; assert.equal(f.call(31307, { pos: 6, id: 13020010 }).res, 1);
  } finally { f.db.close(); }
});

test('handbook uses sparse configuration IDs and explicit persistent activation without unequipping relics', () => {
  const f = fixture(); try {
    const save = getArtifactSave(f.player); save.equips = {}; delete save.owned['13020020']; f.player.markDirty('artifact'); f.player.flush(true);
    const list = () => f.call(31302).handbook_list;
    assert.deepEqual(list().map((r: any) => r.handbood_id), Object.keys(f.data.sheet('god_animal_data', '2')).map(Number));
    const partial = list().find((r: any) => r.handbood_id === 1);
    assert.deepEqual(partial, { handbood_id: 1, god_animal_1: 13020010, god_animal_2: 0, status: 0 });
    assert.equal(f.call(31308, { id: 1 }).res, 0);
    addItem(f.player, 13020020, 1); f.player.flush(true);
    assert.equal(list().find((r: any) => r.handbood_id === 1).status, 1);
    assert.deepEqual(artifactAttrOf(f.data, f.player), {});
    assert.equal(f.call(31307, { id: 13020010, pos: 1 }).res, 1);
    assert.equal(f.call(31308, { id: 13020010 }).res, 0); assert.equal(f.snapshot().equips!['1'].id, 13020010);
    assert.equal(f.call(31308, { id: 1 }).res, 1); assert.equal(f.snapshot().equips!['1'].id, 13020010);
    assert.equal(f.call(31309, { id: 13020010 }).res, 1);
    assert.deepEqual(artifactAttrOf(f.data, f.player), { '11': 2000, '13': 200 });
    assert.equal(f.reload().handbook!['1'], true);
    assert.equal(f.call(31308, { id: 1 }).res, 0);
    save.owned['13020010'] = 0; save.owned['13020020'] = 0;
    assert.equal(list().find((r: any) => r.handbood_id === 1).status, 2);
    assert.deepEqual(artifactAttrOf(f.data, f.player), { '11': 2000, '13': 200 });
  } finally { f.db.close(); }
});

test('handbook activation rolls back even after a partial persistence write', () => {
  const f = fixture(); try {
    const before = f.snapshot(); const persist = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); throw new Error('injected handbook failure'); };
    assert.equal(f.call(31308, { id: 1 }).res, 0);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.packets.some(p => p.cmd === 12011), false);
  } finally { f.db.close(); }
});

test('an equipped artifact cannot be reset and the rejected operation spends nothing', () => {
  const f = fixture(); try {
    addByLabel(f.player, 'gold', 1000); f.player.flush(true); const before = f.snapshot();
    const reply = f.call(31306, { id: 13020010 }); assert.equal(reply.res, 0); assert.match(reply.msg, /已上阵/);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.reload(), before);
    assert.equal(getByLabel(f.player, 'gold'), 1000); assert.equal(countItem(f.player, 14020010), 0);
  } finally { f.db.close(); }
});

function prepareHelp(f: ReturnType<typeof fixture>) {
  const save = getArtifactSave(f.player);
  const ids = [13040010, 13020010, 13020020, 13030010, 13030020, 13040020];
  save.owned = Object.fromEntries([...ids, 13040030, 13040040].map(id => [id, 1]));
  save.equips = Object.fromEntries(ids.map((id, i) => [i + 1, { id, help_id: 0, lev: 1, star: 0, change_lev: 1 }]));
  f.player.markDirty('artifact'); f.player.flush(true); return save;
}

test('artifact transformation gates, atomic payment, seventh star and rebirth refund match native configuration', () => {
  const f = fixture(); try {
    const id = 13040010; const save = getArtifactSave(f.player); save.owned[String(id)] = 18; save.progress![String(id)] = { lev: 1, star: 2 };
    addItem(f.player, 13040080, 10); addItem(f.player, 1000260, 3000); f.player.markDirty('artifact'); f.player.flush(true);
    assert.equal(f.call(31310, { id }).res, 0); getArtifactSave(f.player).progress![String(id)].star = 3;
    f.player.row.lev = 159; assert.equal(f.call(31310, { id }).res, 0); f.player.row.lev = 160;
    f.player.markDirty('artifact'); f.player.flush(true); const before = f.snapshot(); const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected transform failure'); };
    assert.equal(f.call(31310, { id }).res, 0); assert.deepEqual(f.reload(), before); assert.equal(countItem(f.player, 13040080), 10);
    f.repo.saveModule = persist;
    assert.equal(f.call(31310, { id }).res, 1); assert.equal(countItem(f.player, 13040080), 8);
    assert.equal(f.reload().progress![String(id)].change_lev, 1); assert.equal(f.call(31310, { id }).res, 0);
    for (let star = 4; star <= 7; star++) assert.equal(f.call(31304, { id }).lev, star);
    assert.equal(f.call(31304, { id }).res, 0); assert.equal(countItem(f.player, 13040080), 3);
    addByLabel(f.player, 'knife_stone', 100000000);
    assert.equal(f.call(31303, { id, to_lev: 201 }).res, 1); assert.equal(f.reload().progress![String(id)].lev, 201);
    const full = artifactStatsOf(f.data, f.snapshot(), id); assert.ok(full['13'] > 6000 * 8);
    addByLabel(f.player, 'gold', 500); f.player.flush(true);
    assert.equal(f.call(31306, { id }).res, 1); assert.equal(countItem(f.player, 13040080), 10);
    assert.equal(countItem(f.player, 14040010), 1440); assert.equal(f.reload().progress![String(id)], undefined);
  } finally { f.db.close(); }
});

test('help requires level, transformation, six equipped relics and three orange inventory entries', () => {
  const f = fixture(); try {
    assert.equal(f.call(31311, { pos: 1, id: 13020020 }).res, 0);
    const save = prepareHelp(f); f.player.row.lev = 159;
    assert.equal(f.call(31311, { pos: 1, id: 13040030 }).res, 0); f.player.row.lev = 160;
    save.equips!['1'].change_lev = 0;
    assert.equal(f.call(31311, { pos: 1, id: 13040030 }).res, 0); save.equips!['1'].change_lev = 1;
    const sixth = save.equips!['6']; delete save.equips!['6'];
    assert.equal(f.call(31311, { pos: 1, id: 13040030 }).res, 0); save.equips!['6'] = sixth;
    delete save.owned['13040030']; delete save.owned['13040040'];
    assert.equal(f.call(31311, { pos: 1, id: 13020010 }).res, 0);
  } finally { f.db.close(); }
});

test('help cannot duplicate active types and both native 31312 buttons remove the helper atomically', () => {
  const f = fixture(); try {
    prepareHelp(f);
    for (const id of [0, 13040010, 13020010]) assert.equal(f.call(31311, { pos: 1, id }).res, 0);
    assert.equal(f.call(31311, { pos: 1, id: 13040030 }).id, 13040010);
    assert.equal(f.reload().equips!['1'].help_id, 13040030);
    assert.equal(f.call(31311, { pos: 2, id: 13040030 }).res, 0);
    assert.equal(f.call(31307, { pos: 2, id: 13040030 }).res, 0);
    for (const type of [0, 3, 1.5]) assert.equal(f.call(31312, { pos: 1, type }).res, 0);
    for (const type of [1, 2]) {
      assert.deepEqual(f.call(31312, { pos: 1, type }), { res: 1, msg: '', id: 13040010, help_id: 13040030, type });
      assert.equal(f.reload().equips!['1'].help_id, 0);
      if (type === 1) assert.equal(f.call(31311, { pos: 1, id: 13040030 }).res, 1);
    }
    assert.equal(f.call(31312, { pos: 1, type: 2 }).res, 0);
    assert.equal(f.call(31311, { pos: 1, id: 13040040 }).res, 1);
    const before = f.snapshot(); const persist = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); throw new Error('injected help failure'); };
    assert.equal(f.call(31312, { pos: 1, type: 1 }).res, 0);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('hero artifact attributes use aggregate twenty percent divided by six and retain helper critical damage', () => {
  const f = fixture(); try {
    const save = getArtifactSave(f.player);
    save.equips = { '1': { id: 13020010, help_id: 0, lev: 1, star: 0 } };
    assert.equal(artifactStatsOf(f.data, save, 13020010)['13'], 2400);
    assert.equal(artifactAttrOf(f.data, f.player)['13'], 80);
    save.owned['13040030'] = 1; save.progress!['13040030'] = { star: 1 }; save.equips!['1'].help_id = 13040030;
    assert.equal(artifactStatsOf(f.data, save, 13020010, 13040030)['13'], 2640);
    const attrs = artifactAttrOf(f.data, f.player); assert.equal(attrs['13'], 88); assert.equal(attrs['18'], 100);
    save.equips!['2'] = { id: 13020020, help_id: 0, lev: 1, star: 0 };
    const raw = artifactStatsOf(f.data, save, 13020010, 13040030)['13'] + artifactStatsOf(f.data, save, 13020020)['13'];
    assert.equal(artifactAttrOf(f.data, f.player)['13'], Math.floor(.2 * raw / 6));
  } finally { f.db.close(); }
});
