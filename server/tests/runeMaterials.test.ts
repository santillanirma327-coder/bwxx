import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RuneModule, getRuneSave } from '../src/game/modules/rune.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { addItem, countItem, getBag } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { StorageType } from '../src/game/modules/bag.ts';

const data = new GameData('data/config');
const hero = (p: Player, id = 1) => getHeroes(p).heroes.find(h => h.id === id)!;
const state = (p: Player) => structuredClone({ hero: getHeroes(p), bag: getBag(p), rune: getRuneSave(p) });
function totals(p: Player) {
  const out: Record<string, number> = {};
  const add = (id: number, n: number) => {
    const row = data.record<any>('hero_rune_data', '5', id);
    if (row) out[row.group] = (out[row.group] ?? 0) + n * 2 ** (row.level - 1);
  };
  for (const it of getBag(p).items) add(it.base_id, it.num);
  for (const h of getHeroes(p).heroes) for (const s of h.soul_list ?? []) add(s.soul_base_id, 1);
  return Object.fromEntries(Object.entries(out).filter(([, n]) => n !== 0));
}
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'rune-materials', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Materials', lev: 220, career: 0, sex: 1, realm: 0, gold: 0 }));
  player.set('hero', { heroes: [105010, 205010].map((id, i) => createHero(id, i + 1, 100, 10)), next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '1': 1 } }); player.set('rune', { runes: [9003001, 9004001], books: [] });
  hero(player).rune_id = 9003001; hero(player, 2).rune_id = 9004001; getBag(player);
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1795000000, log: { info() {}, error() {}, warn() {} }, invalidateRank() {} };
  const session: any = { world, player, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  new RuneModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: any) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const prepare = () => { player.markDirty('hero'); assert.equal(player.flush(true), true); };
  return { player, repo, call, prepare, cold: () => new Player(repo, repo.getRole(player.rid)!) };
}

for (const tarPos of [1, 2]) test(`self snatch to slot ${tarPos} refuses without duplicating or moving a soul`, t => {
  const f = fixture(t); hero(f.player).soul_list = [{ pos: 2, soul_base_id: 8110101 }]; f.prepare();
  const before = state(f.player);
  assert.equal(f.call(20913, { src_hero_id: 1, src_pos: 2, tar_hero_id: 1, tar_pos: tarPos }).res, 0);
  assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
});

test('snatching another hero replaces the target once and returns its old soul', t => {
  const f = fixture(t); hero(f.player).soul_list = [{ pos: 2, soul_base_id: 8110101 }];
  hero(f.player, 2).soul_list = [{ pos: 2, soul_base_id: 8110301 }]; f.prepare(); const before = totals(f.player);
  const args = { src_hero_id: 1, src_pos: 2, tar_hero_id: 2, tar_pos: 2 };
  assert.equal(f.call(20913, args).res, 1); assert.deepEqual(hero(f.player).soul_list, []);
  assert.deepEqual(hero(f.player, 2).soul_list, [{ pos: 2, soul_base_id: 8110101 }]); assert.equal(countItem(f.player, 8110301), 1);
  assert.equal(f.call(20913, args).res, 0); assert.deepEqual(totals(f.player), before); assert.deepEqual(state(f.cold()), state(f.player));
});

for (const equipped of [0, 8110101, 8110301, 8110103, 8110104]) {
  test(`quick compose preserves materials with previous slot soul ${equipped}`, t => {
    const f = fixture(t); if (equipped) hero(f.player).soul_list = [{ pos: 2, soul_base_id: equipped }];
    addItem(f.player, 8110101, 1); addItem(f.player, 8110102, 2); f.prepare(); const before = totals(f.player);
    assert.equal(f.call(17061, { hero_id: 1, soul_id: 8110103, type: 1, pos: 2 }).res, 1);
    assert.deepEqual(hero(f.player).soul_list, [{ pos: 2, soul_base_id: 8110103 }]);
    assert.deepEqual(totals(f.player), before); assert.equal(countItem(f.player, 8110101), equipped === 8110101 ? 2 : 1);
    if (equipped && equipped !== 8110101) assert.equal(countItem(f.player, equipped), 1);
    assert.deepEqual(state(f.cold()), state(f.player));
  });
}

for (const type of [0, 1]) test(`compose type ${type} refuses a duplicate group in another slot before consuming`, t => {
  const f = fixture(t); hero(f.player).soul_list = [{ pos: 1, soul_base_id: 8110101 }]; addItem(f.player, 8110102, 2); f.prepare();
  const before = state(f.player); assert.equal(f.call(17061, { hero_id: 1, soul_id: 8110103, type, pos: 2 }).res, 0);
  assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
});

for (const [a, b, c] of [[4, 0, 0], [2, 1, 0], [1, 2, 0], [0, 2, 0], [0, 0, 1], [3, 1, 0], [1, 1, 0], [0, 1, 0]]) {
  test(`quick compose exact change inventory ${a}/${b}/${c}`, t => {
    const f = fixture(t); for (const [id, n] of [[8110101, a], [8110102, b], [8110103, c]]) if (n) addItem(f.player, id, n);
    f.prepare(); const before = totals(f.player), original = state(f.player), enough = a + b * 2 >= 4;
    assert.equal(f.call(17061, { hero_id: 0, soul_id: 8110103, type: 1, pos: 0 }).res, enough ? 1 : 0);
    assert.deepEqual(totals(f.player), before); if (!enough) assert.deepEqual(state(f.player), original);
    assert.deepEqual(state(f.cold()), state(f.player));
  });
}

test('ordinary compose only consumes its direct recipe, including the equipped material', t => {
  const f = fixture(t); hero(f.player).soul_list = [{ pos: 2, soul_base_id: 8110102 }];
  addItem(f.player, 8110102, 1); addItem(f.player, 8110101, 10); f.prepare(); const before = totals(f.player);
  assert.equal(f.call(17061, { hero_id: 1, soul_id: 8110103, type: 0, pos: 2 }).res, 1);
  assert.equal(countItem(f.player, 8110101), 10); assert.equal(countItem(f.player, 8110102), 0);
  assert.deepEqual(totals(f.player), before); assert.deepEqual(state(f.cold()), state(f.player));
});

test('replacement refund and material debit roll back together after a partial save', t => {
  const f = fixture(t); hero(f.player).soul_list = [{ pos: 2, soul_base_id: 8110301 }]; addItem(f.player, 8110102, 2); f.prepare();
  const before = state(f.player), write = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { write(...args); throw Error('partial material write'); };
  const args = { hero_id: 1, soul_id: 8110103, type: 1, pos: 2 };
  assert.equal(f.call(17061, args).res, 0); assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
  f.repo.saveModule = write; assert.equal(f.call(17061, args).res, 1);
  assert.equal(countItem(f.player, 8110301), 1); assert.deepEqual(totals(f.player), totals(f.cold()));
});

test('all configured upgrade recipes conserve each group and leave surplus lower souls untouched', t => {
  let checked = 0;
  for (const row of Object.values(data.sheet<any>('hero_rune_data', '5'))) {
    if (row.level <= 1) continue;
    const recipe = data.record<any>('comb_data', '12', row.soul_id);
    const material = data.record<any>('hero_rune_data', '5', recipe.comb_soul_id);
    assert.equal(recipe.comb_num, 2); assert.equal(material.level, row.level - 1);
    const f = fixture(t); addItem(f.player, recipe.comb_soul_id, recipe.comb_num);
    const low = Object.values(data.sheet<any>('hero_rune_data', '5')).find(s => s.group === row.group && s.level === 1)!;
    addItem(f.player, low.soul_id, 1); f.prepare(); const before = totals(f.player);
    assert.equal(f.call(17061, { hero_id: 0, soul_id: row.soul_id, type: 1, pos: 0 }).res, 1);
    assert.equal(countItem(f.player, row.soul_id), 1); assert.equal(countItem(f.player, low.soul_id), 1);
    assert.deepEqual(totals(f.player), before); assert.deepEqual(state(f.cold()), state(f.player)); checked++;
  }
  assert.equal(checked, 188);
});

test('quick composition handles large stacks as counts and consumes only the exact recipe', t => {
  const f = fixture(t); addItem(f.player, 8230101, 1_000_000_000); f.prepare(); const before = totals(f.player);
  assert.equal(f.call(17061, { hero_id: 0, soul_id: 8230108, type: 1, pos: 0 }).res, 1);
  assert.equal(countItem(f.player, 8230101), 1_000_000_000 - 128); assert.equal(countItem(f.player, 8230108), 1);
  assert.deepEqual(totals(f.player), before); assert.deepEqual(state(f.cold()), state(f.player));
});

test('compose sends the committed full inventory before success opens the next native cost panel', t => {
  const f = fixture(t); hero(f.player).soul_list = [{ pos: 2, soul_base_id: 8110102 }];
  addItem(f.player, 8110101, 1); addItem(f.player, 8110102, 3); f.prepare();
  const received: any[] = []; let savedAtAck = -1;
  // The handler's session wrapper ultimately calls this callback; record the real packet order.
  const module = new RuneModule(), handlers = new Map<number, any>();
  module.register({ on: (cmd, h) => handlers.set(cmd, h) });
  const world: any = { deps: { ...WORLD_DEPS(data), repo: f.repo }, now: () => 1795000000, log: { info() {}, error() {}, warn() {} }, invalidateRank() {} };
  const session: any = { world, player: f.player, send: (cmd: number, payload: any) => {
    if (cmd === 17061 && payload.res === 1) savedAtAck = countItem(f.cold(), 8110102);
    received.push({ cmd, data: structuredClone(payload) });
  } };
  handlers.get(17061)({ cmd: 17061, data: { hero_id: 1, soul_id: 8110103, type: 1, pos: 2 }, world, session, reply: session.send });
  assert.equal(received.findLast(p => p.cmd === 17061)?.data.res, 1);
  const ack = received.findIndex(p => p.cmd === 17061), bag = received.findIndex(p => p.cmd === 17000 && p.data.storagetype === StorageType.backpack);
  assert.ok(bag >= 0 && bag < ack, 'Native success handler must already have the new inventory');
  assert.equal(received[bag].data.items.find((it: any) => it.base_id === 8110102)?.quantity, 2);
  assert.equal(savedAtAck, 2, 'Inventory notification must follow database commit');
});
