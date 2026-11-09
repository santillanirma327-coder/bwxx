import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { ourUnits } from '../src/game/services/battleUnits.ts';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';
import { baselineOurUnits } from './helpers/battleUnitsBaseline.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext, count = 88) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'battle-projection', zoneId: 1 });
  let now = 2_000_000_000;
  const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: '战斗投影', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }), () => now);
  const heroes = Array.from({ length: count }, (_, i) => createHero([105010, 105020, 105030, 205010, 305010, 405010][i % 6], i + 1, 150, 10));
  p.set('hero', { heroes, next_id: count + 1, max_num: 100, buy_count: 0 });
  p.set('formation', { pos: Object.fromEntries(heroes.slice(0, 6).map(h => [h.id, h.id])) });
  p.flush(true);
  const ctx: any = { world: { deps: { ...WORLD_DEPS(data), repo }, now: () => now } };
  return { db, repo, p, heroes, ctx, setNow: (value: number) => { now = value; } };
}

test('battle projections retain every baseline unit field for empty, small, large and alternate teams', t => {
  for (const count of [0, 1, 6, 88]) {
    const f = fixture(t, count);
    for (const pos of [undefined, {}, { 1: 1 }, { 1: 6, 2: 1, 3: 6, 4: 999 }, { 0: 1, 7: 2 }]) {
      assert.deepEqual(ourUnits(f.ctx, previewPlayer(f.p), undefined, 1, pos), baselineOurUnits(f.ctx, previewPlayer(f.p), undefined, 1, pos));
    }
  }
});

test('six battle units validate the real hero roster once and share one dragon view', t => {
  const f = fixture(t), readValidated = f.p.readValidated.bind(f.p), read = f.p.read.bind(f.p);
  let validations = 0, dragonReads = 0;
  f.p.readValidated = ((key: string, validate: (value: unknown) => void) => {
    if (key === 'hero') validations++;
    return readValidated(key, validate);
  }) as Player['readValidated'];
  f.p.read = ((key: string) => { if (key === 'dgn') dragonReads++; return read(key); }) as Player['read'];
  assert.equal(ourUnits(f.ctx, f.p).length, 6);
  assert.equal(validations, 1); assert.equal(dragonReads, 1);
});

test('battle projections retain local assists, foreign hero precedence, full teams and fallback', t => {
  const f = fixture(t, 8), foreign = createHero(405020, 999, 200, 12);
  const collision = { ...createHero(205020, 1, 300, 12), tactics_list: [] };
  const tacticsId = Number(Object.entries(data.sheet<any>('tactics_data', 'tactics_data')).find(([, row]) => Object.keys(row.attr ?? {}).length)![0]);
  f.heroes[0].tactics_list = [{ pos: 1, base_id: tacticsId }];
  foreign.tactics_list = [{ pos: 1, base_id: tacticsId }];
  for (const extra of [[], [foreign], [collision, foreign]]) {
    for (const positions of [undefined, { 1: 1, 2: 999 }, { 1: 1 }, {}]) {
      for (const assist of [undefined, { heroId: 7, pos: 2 }, { heroId: 999, pos: 3 }]) {
        assert.deepEqual(ourUnits(f.ctx, previewPlayer(f.p), assist, 1, positions, extra), baselineOurUnits(f.ctx, previewPlayer(f.p), assist, 1, positions, extra));
      }
    }
  }
});

test('dragon residents, linked donors, tactics and expiring bonuses retain baseline battle projections', t => {
  const f = fixture(t, 8);
  f.heroes[7].base_id = 506010; f.heroes[7].link_id = 1; f.heroes[0].link_id = 8;
  f.p.set('formation', { pos: { 1: 7, 2: 8 } });
  f.p.set('dgn', { status: 1, level: 330, unlock: 0, slots: { 1: { hero_id: 7, cd: 0, put_lev: 150 } } });
  f.p.set('horse', { handbookTaken: { 1: 1 } }); f.p.set('rune', { runes: [], books: [1, 2] });
  f.p.set('tactics', { wear: {}, bookTaken: { 1: true } });
  f.p.set('title', { owned: { 3000001: { permanent: false, expire: 2_000_000_001 } } });
  f.p.set('animalSoul', { owned: { 3403010: { expire: 2_000_000_001, hero_id: 7, red: 0 } } });
  const compare = () => {
    const result = ourUnits(f.ctx, previewPlayer(f.p));
    assert.deepEqual(result, baselineOurUnits(f.ctx, previewPlayer(f.p))); return result;
  };
  const active = compare(); f.setNow(2_000_000_001); const expired = compare();
  assert.notDeepEqual(active, expired);
  f.heroes[6].lev = 200; f.p.markDirty('hero'); compare();
  f.p.set('formation', { pos: { 1: 1, 2: 8 } }); assert.deepEqual(compare(), []);
});

for (const source of ['sql', 'pending']) test(`battle roster reuse still rejects bad ${source} before creating units`, t => {
  const f = fixture(t);
  if (source === 'sql') f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'hero');
  else f.heroes[0].lev = -1;
  const sql = f.db.all('SELECT * FROM role_module ORDER BY module'), pending = structuredClone(f.p.peek('hero')), dirty = f.p.dirtyCount;
  assert.throws(() => ourUnits(f.ctx, f.p));
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), sql);
  assert.deepEqual(f.p.peek('hero'), pending); assert.equal(f.p.dirtyCount, dirty);
});

test('battle previews preserve source SQL and heroes while observing the next unsaved growth', t => {
  const f = fixture(t), sql = f.db.all('SELECT * FROM role_module ORDER BY module'), saved = structuredClone(f.heroes);
  const before = ourUnits(f.ctx, previewPlayer(f.p));
  assert.deepEqual(f.heroes, saved); assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), sql);
  f.heroes[0].lev += 10; f.p.markDirty('hero');
  const next = ourUnits(f.ctx, previewPlayer(f.p)); assert.ok(next[0].hp_max > before[0].hp_max);
  assert.deepEqual(next, baselineOurUnits(f.ctx, previewPlayer(f.p)));
  next[0].buffs.set('test', {} as never);
  assert.equal(ourUnits(f.ctx, previewPlayer(f.p))[0].buffs.size, 0);
});
