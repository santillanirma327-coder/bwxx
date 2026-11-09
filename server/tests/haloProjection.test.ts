import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero, currentHalo, findHero, toNum, type HeroEntity } from '../src/game/services/heroState.ts';
import { haloBonus } from '../src/game/services/fighting.ts';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';

const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'halo-projection', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: '阵法投影', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
  const heroes = Array.from({ length: 88 }, (_, i) => createHero(105010, i + 1, 150, 10));
  const pos = Object.fromEntries(heroes.slice(0, 6).map(h => [h.id, h.id]));
  p.set('hero', { heroes, next_id: 89, max_num: 100, buy_count: 0 }); p.set('formation', { pos }); assert.ok(p.flush(true));
  return { db, repo, p, heroes, pos };
}

// Original per-position lookup, retained as an independent numerical oracle.
function baselineHalo(player: Player, formation?: Record<string, number>, extra: HeroEntity[] = []) {
  const pos = formation ?? player.get<{ pos: Record<string, number> }>('formation', () => ({ pos: {} })).pos;
  const realms: number[] = [];
  for (const heroId of Object.values(pos)) {
    const hero = extra.find(h => h.id === toNum(heroId)) ?? findHero(player, toNum(heroId));
    if (!hero) continue;
    const base = data.record<any>('hero_data', 'heroBase', hero.base_id); if (base) realms.push(Number(base.realm ?? 0));
  }
  return haloBonus(data, realms);
}

test('six-position halo reads and validates the actual hero roster only once', t => {
  const f = fixture(t), readValidated = f.p.readValidated.bind(f.p); let validations = 0;
  f.p.readValidated = ((key: string, validate: (value: unknown) => void) => {
    if (key === 'hero') validations++; return readValidated(key, validate);
  }) as Player['readValidated'];
  assert.deepEqual(currentHalo(f.p, data, f.pos), baselineHalo(previewPlayer(f.p), f.pos));
  assert.equal(validations, 1);
});

test('halo preserves duplicate, unknown, partial external and colliding hero lookup semantics', t => {
  const f = fixture(t), collision = createHero(205010, 1, 150, 10), foreign = createHero(305010, 999, 150, 10);
  for (const pos of [undefined, {}, { 1: 1 }, { 1: 1, 2: 1, 3: 2, 4: 999 }, { 1: 999, 2: -1, 3: NaN }]) {
    for (const extra of [[], [collision], [foreign, collision], f.heroes]) {
      assert.deepEqual(currentHalo(previewPlayer(f.p), data, pos, extra), baselineHalo(previewPlayer(f.p), pos, extra));
    }
  }
});

test('empty or entirely external halos never read or initialize the local roster', t => {
  const f = fixture(t), view = previewPlayer(f.p);
  view.readValidated = () => { throw Error('local roster must remain unread'); };
  assert.equal(currentHalo(view, data, {}), null);
  assert.deepEqual(currentHalo(view, data, f.pos, f.heroes), baselineHalo(previewPlayer(f.p), f.pos, f.heroes));
});

for (const source of ['sql', 'pending']) test(`halo still rejects a corrupt ${source} roster without changing evidence`, t => {
  const f = fixture(t);
  if (source === 'sql') f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'hero');
  else f.heroes[0].lev = -1;
  const sql = f.db.all('SELECT * FROM role_module ORDER BY module'), pending = structuredClone(f.p.peek('hero')), dirty = f.p.dirtyCount;
  assert.throws(() => currentHalo(f.p, data, f.pos));
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), sql);
  assert.deepEqual(f.p.peek('hero'), pending); assert.equal(f.p.dirtyCount, dirty);
});

test('a later halo calculation sees direct roster edits and alternate formations immediately', t => {
  const f = fixture(t), sql = f.db.all('SELECT * FROM role_module ORDER BY module');
  const before = currentHalo(f.p, data, f.pos);
  f.heroes[0].base_id = 205010;
  const next = currentHalo(f.p, data, f.pos); assert.notDeepEqual(next, before);
  assert.deepEqual(next, baselineHalo(previewPlayer(f.p), f.pos));
  assert.deepEqual(currentHalo(f.p, data, { 1: 2, 2: 3, 3: 4 }), baselineHalo(previewPlayer(f.p), { 1: 2, 2: 3, 3: 4 }));
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), sql);
});
