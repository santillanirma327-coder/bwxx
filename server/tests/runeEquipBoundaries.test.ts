import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RuneModule, getRuneSave } from '../src/game/modules/rune.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { addItem, getBag } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const hero = (p: Player, id = 1) => getHeroes(p).heroes.find(h => h.id === id)!;
const snapshot = (p: Player) => structuredClone({ heroes: getHeroes(p), bag: getBag(p), rune: getRuneSave(p) });
function fixture(t: TestContext, level = 175) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'rune-boundaries', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Boundaries', lev: level, career: 0, sex: 1, realm: 0, gold: 0 }));
  player.set('hero', { heroes: [105010, 205010].map((id, i) => createHero(id, i + 1, 100, 10)), next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '1': 1 } }); player.set('rune', { runes: [9003001, 9004001], books: [] });
  hero(player).rune_id = 9003001; hero(player, 2).rune_id = 9004001;
  hero(player, 2).soul_list = [{ pos: 2, soul_base_id: 8110101 }];
  addItem(player, 8110301, 1); addItem(player, 8110101, 2);
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1795000000, log: { info() {}, error() {}, warn() {} }, invalidateRank() {} };
  const session: any = { world, player, send: (cmd: number, payload: any) => packets.push({ cmd, data: structuredClone(payload) }) };
  new RuneModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const prepare = () => { player.markDirty('hero'); assert.equal(player.flush(true), true); };
  return { player, repo, call, prepare, cold: () => new Player(repo, repo.getRole(player.rid)!) };
}
const cases = [
  { cmd: 20903, args: { hero_id: 1, rune_id: 9004001 } },
  { cmd: 20904, args: { src_hero_id: 2, tar_hero_id: 1 } },
  { cmd: 20905, args: { hero_id: 1, item_id: 8110301, pos: 2 } },
  { cmd: 20909, args: { hero_id: 1 } },
  { cmd: 20913, args: { src_hero_id: 2, src_pos: 2, tar_hero_id: 1, tar_pos: 2 } },
  { cmd: 17061, args: { hero_id: 1, soul_id: 8110102, pos: 2, type: 0 } },
];
const lowMax = Number(Object.entries(data.sheet<any>('hero_data', 'heroBase')).find(([, row]) => row.max_star === 9)![0]);
for (const scenario of cases) {
  for (const reason of ['role-level', 'hero-star', 'hero-max-star'] as const) test(`S${scenario.cmd} refuses ${reason} before changing equipment or materials`, t => {
    const f = fixture(t, reason === 'role-level' ? 174 : 175);
    if (reason === 'hero-star') hero(f.player).star = 9;
    if (reason === 'hero-max-star') hero(f.player).base_id = lowMax;
    f.prepare(); const before = snapshot(f.player);
    assert.equal(f.call(scenario.cmd, scenario.args).res, 0);
    assert.deepEqual(snapshot(f.player), before); assert.deepEqual(snapshot(f.cold()), before);
  });
  test(`S${scenario.cmd} accepts role level 175 and a supported ten-star target`, t => {
    const f = fixture(t); f.prepare(); assert.equal(f.call(scenario.cmd, scenario.args).res, 1);
    assert.deepEqual(snapshot(f.player), snapshot(f.cold()));
  });
}

test('a locked legacy hero may unload souls and its rune to recover every material once', t => {
  const f = fixture(t, 174); hero(f.player).star = 9; hero(f.player).soul_list = [{ pos: 2, soul_base_id: 8110301 }];
  f.prepare(); assert.equal(f.call(20907, { hero_id: 1, pos: 2 }).res, 1);
  assert.equal(f.call(20906, { hero_id: 1 }).res, 1); assert.equal(f.call(20908, { hero_id: 1 }).res, 1);
  assert.equal(getBag(f.player).items.find(it => it.base_id === 8110301)?.num, 2);
  assert.deepEqual(snapshot(f.player), snapshot(f.cold()));
});

test('a locked source may transfer its existing rune to an eligible target', t => {
  const f = fixture(t); hero(f.player, 2).star = 9; f.prepare();
  assert.equal(f.call(20904, { src_hero_id: 2, tar_hero_id: 1 }).res, 1);
  assert.equal(hero(f.player, 2).rune_id, 0); assert.equal(hero(f.player).rune_id, 9004001);
  assert.deepEqual(snapshot(f.player), snapshot(f.cold()));
});
