import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RuneModule, getRuneSave } from '../src/game/modules/rune.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { addItem, countItem, getBag } from '../src/game/services/item.ts';
import { StorageType } from '../src/game/modules/bag.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
const hero = (p: Player, id: number) => getHeroes(p).heroes.find(h => h.id === id)!;
const state = (p: Player) => structuredClone({ hero: getHeroes(p), bag: getBag(p), rune: getRuneSave(p) });
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'rune-lifecycle', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Lifecycle', lev: 175, career: 0, sex: 1, realm: 0, gold: 0 }));
  player.set('hero', { heroes: [105010, 205010, 305010, 405010].map((id, i) => createHero(id, i + 1, 100, 10)), next_id: 5, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '1': 1 } }); player.set('rune', { runes: [9004001, 9003001, 9003002], books: [] });
  hero(player, 1).rune_id = 9004001; hero(player, 1).soul_list = [{ pos: 2, soul_base_id: 8110102 }];
  hero(player, 2).rune_id = 9003001; hero(player, 3).rune_id = 9003002; hero(player, 3).soul_list = [{ pos: 1, soul_base_id: 8120301 }];
  hero(player, 4).soul_list = [{ pos: 1, soul_base_id: 8110301 }]; // Legacy orphan is not equipped.
  addItem(player, 8110301, 1); addItem(player, 9103001, 21);
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1795000000, log: { info() {}, error() {}, warn() {} }, invalidateRank() {} };
  const session: any = { world, player, send: (cmd: number, payload: any) => packets.push({ cmd, data: structuredClone(payload) }) };
  new RuneModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const prepare = () => { player.markDirty('hero'); player.markDirty('rune'); assert.equal(player.flush(true), true); };
  return { player, repo, packets, call, prepare, cold: () => new Player(repo, repo.getRole(player.rid)!) };
}

test('rune composition refreshes committed chips before native success and owned-list rebuilds', t => {
  const f = fixture(t); getRuneSave(f.player).runes = [9004001]; f.prepare();
  assert.equal(f.call(17060, { rune_id: 9003001 }).res, 1);
  const bag = f.packets.findIndex(p => p.cmd === 17000 && p.data.storagetype === StorageType.backpack);
  assert.ok(bag >= 0 && bag < f.packets.findIndex(p => p.cmd === 17060));
  assert.ok(bag < f.packets.findIndex(p => p.cmd === 20901));
  assert.equal(f.packets[bag].data.items.find((i: any) => i.base_id === 9103001).quantity, 1);
  assert.equal(countItem(f.cold(), 9103001), 1); assert.deepEqual(getRuneSave(f.cold()).runes, [9004001, 9003001]);
  const after = state(f.player); assert.equal(f.call(17060, { rune_id: 9003001 }).res, 0); assert.deepEqual(state(f.player), after);
});

test('worn soul choices contain only other equipped heroes, preserve realm filtering and never include bag or orphan items', t => {
  const f = fixture(t); f.prepare(); const before = state(f.player);
  assert.deepEqual(f.call(20912, { hero_id: 2, pos: 2 }).soul_list,
    [{ base_id: 8110102, hero_id: 1, hero_name: '司马懿', pos: 2 }]);
  assert.deepEqual(f.call(20912, { hero_id: 2, pos: 1 }).soul_list.map((s: any) => [s.hero_id, s.base_id]), [[1, 8110102], [3, 8120301]]);
  assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
});

for (const [hero_id, pos] of [[2, 0], [2, -1], [2, 99], [4, 1], [9999, 1]]) test(`invalid soul selector ${hero_id}/${pos} is empty and read-only`, t => {
  const f = fixture(t); f.prepare(); const before = state(f.player);
  f.repo.saveModule = () => { assert.fail('Selector queries must not write'); };
  assert.deepEqual(f.call(20912, { hero_id, pos }), { soul_list: [] }); assert.deepEqual(state(f.player), before);
});

test('both rune selector pages preserve owner names and soul positions without writing', t => {
  const f = fixture(t); f.prepare(); const before = state(f.player);
  f.repo.saveModule = () => { assert.fail('Rune list query must not write'); };
  for (const page of [0, 1]) {
    const out = f.call(20911, { hero_id: 2, page }); assert.equal(out.hero_id, 2); assert.equal(out.page, page);
    assert.deepEqual(out.rune_list.find((r: any) => r.base_id === 9004001), { base_id: 9004001, hero_id: 1, hero_name: '司马懿', soul_list: [{ pos: 2, soul_base_id: 8110102 }] });
  }
  assert.deepEqual(state(f.player), before);
});

test('candidate queries ignore invalid source slots without repairing legacy saves in memory', t => {
  const f = fixture(t); hero(f.player, 1).soul_list!.push({ pos: 99, soul_base_id: 8110301 });
  f.prepare(); const before = state(f.player);
  assert.deepEqual(f.call(20912, { hero_id: 2, pos: 2 }).soul_list.map((s: any) => s.pos), [2]);
  assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
});

test('rune and soul candidate queries leave a missing legacy soul_list field untouched', t => {
  const f = fixture(t); delete hero(f.player, 1).soul_list; f.prepare(); const before = state(f.player);
  f.call(20911, { hero_id: 2, page: 1 }); f.call(20912, { hero_id: 2, pos: 1 });
  assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
});
