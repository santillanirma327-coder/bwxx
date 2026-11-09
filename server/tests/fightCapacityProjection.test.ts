import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero, HeroModule, type HeroSave } from '../src/game/modules/hero.ts';
import { computeFightCapacity } from '../src/game/modules/role.ts';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';
import { baselineFightCapacity } from './helpers/fightCapacityBaseline.ts';

const data = new GameData('data/config');
function fixture(t: TestContext, count = 88) {
  const db = new Db(':memory:'), repo = new Repo(db);
  t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'fc-projection', zoneId: 1 });
  let now = 2_000_000_000;
  const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: '战力投影', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }), () => now);
  const ids = [105010, 205010, 305010, 405010, 105020, 205020];
  const heroes = Array.from({ length: count }, (_, i) => createHero(ids[i % ids.length], i + 1, 40 + i % 10, 6));
  p.set('hero', { heroes, next_id: count + 1, max_num: 100, buy_count: 0 });
  p.set('formation', { pos: Object.fromEntries(heroes.slice(0, 6).map(h => [h.id, h.id])) });
  p.flush(true);
  return { p, db, repo, heroes, setNow: (value: number) => { now = value; } };
}

test('capacity keeps exact baseline values for empty, one, six, large, and alternate formations', t => {
  for (const count of [0, 1, 6, 88]) {
    const f = fixture(t, count);
    for (const pos of [undefined, {}, { 1: 1 }, { 1: 6, 2: 1, 3: 6, 4: 999 }, { 1: -1, 2: 0, 3: NaN }]) {
      assert.equal(computeFightCapacity(previewPlayer(f.p), data, pos), baselineFightCapacity(previewPlayer(f.p), data, pos), `${count} / ${JSON.stringify(pos)}`);
    }
    assert.equal(computeFightCapacity(previewPlayer(f.p)), baselineFightCapacity(previewPlayer(f.p)));
  }
});

test('capacity projects only deployed heroes once and shares horse and rune book reads per call', t => {
  const f = fixture(t), view = previewPlayer(f.p), reads = new Map<string, number>(), gets = new Map<string, number>();
  const read = view.read.bind(view), get = view.get.bind(view);
  view.read = ((key: string) => { reads.set(key, (reads.get(key) ?? 0) + 1); return read(key); }) as typeof view.read;
  view.get = ((key: string, init: () => unknown) => { gets.set(key, (gets.get(key) ?? 0) + 1); return get(key, init); }) as typeof view.get;
  const expected = baselineFightCapacity(previewPlayer(f.p), data);
  assert.equal(computeFightCapacity(view, data), expected);
  assert.equal(reads.get('dgn'), 1, 'six deployed ordinary heroes share one dragon roster projection within this calculation');
  assert.equal(reads.get('horse'), 1, 'flat attributes and fixed power share one book projection');
  assert.equal(reads.get('rune'), 1, 'each hero must not repeat the player-wide rune book');
  assert.equal(gets.get('rune') ?? 0, 0, 'read-only capacity must not initialize rune ownership');
});

test('capacity validates its hero roster once and reuses deployed hero rows for halo and tactics', t => {
  const f = fixture(t), view = previewPlayer(f.p);
  let heroValidations = 0;
  const readValidated = view.readValidated.bind(view);
  view.readValidated = ((key: string, validate: (value: unknown) => void) => {
    if (key === 'hero') heroValidations++;
    return readValidated(key, validate);
  }) as typeof view.readValidated;
  computeFightCapacity(view, data);
  assert.equal(heroValidations, 1);
});

test('all shared bonuses retain baseline arithmetic and native hero panel totals', t => {
  const f = fixture(t, 8);
  f.p.row.vip_lev = 5;
  f.p.set('horse', { handbookTaken: { 1: 1 } });
  f.p.set('rune', { runes: [], books: [1, 2] });
  f.p.set('soulBook', { groups: { 1: { souls: { 1: 4 }, skills: { 1: 1 } } }, collections: [], resetAt: {} });
  f.p.set('title', { owned: { 3000001: { permanent: true, expire: 0 }, 3000008: { permanent: false, expire: 2_000_000_001 } } });
  f.p.set('tactics', { wear: {}, bookTaken: { 1: true } });
  const plain = fixture(t, 8);
  const actual = computeFightCapacity(previewPlayer(f.p), data);
  assert.ok(actual > computeFightCapacity(previewPlayer(plain.p), data));
  assert.equal(actual, baselineFightCapacity(previewPlayer(f.p), data));
  const panel = new HeroModule();
  assert.equal(actual, f.heroes.slice(0, 6).reduce((sum, h) => sum + Number(panel.heroToProto(h, data, previewPlayer(f.p)).fc), 0));
});

test('each new calculation sees unsaved growth, alternate teams, VIP, expiry and config edits', t => {
  const f = fixture(t, 6), local = new GameData('data/config');
  const value = () => {
    const actual = computeFightCapacity(previewPlayer(f.p), local);
    assert.equal(actual, baselineFightCapacity(previewPlayer(f.p), local));
    return actual;
  };
  let previous = value();
  f.heroes[0].lev += 10; f.p.markDirty('hero');
  assert.notEqual(value(), previous); previous = value();
  f.p.row.vip_lev = 5; assert.notEqual(value(), previous); previous = value();
  f.p.set('title', { owned: { 3000001: { permanent: false, expire: 2_000_000_001 } } });
  assert.notEqual(value(), previous); previous = value();
  f.setNow(2_000_000_001); assert.notEqual(value(), previous);
  f.p.set('rune', { runes: [], books: [1] }); previous = value();
  const book = local.record<any>('hero_rune_data', '4', 1);
  book.power = Number(book.power) + 101; assert.equal(value() - previous, 606);
  f.p.set('formation', { pos: { 1: 6 } });
  assert.ok(value() > 0); assert.equal(computeFightCapacity(previewPlayer(f.p), local, { 1: 3, 2: 5 }), baselineFightCapacity(previewPlayer(f.p), local, { 1: 3, 2: 5 }));
});

test('dragon residents and linked growth keep baseline and hero panel power', t => {
  const f = fixture(t, 8);
  for (const h of f.heroes.slice(0, 6)) { h.lev = 150; h.star = 10; h.stage = 6; }
  f.heroes[7].base_id = 506010; f.heroes[7].link_id = 1; f.heroes[0].link_id = 8;
  f.p.set('formation', { pos: { 1: 7, 2: 8 } });
  f.p.set('dgn', { status: 1, level: 330, unlock: 0, slots: { 1: { hero_id: 7, cd: 0, put_lev: 46 } } });
  const actual = computeFightCapacity(previewPlayer(f.p), data);
  assert.equal(actual, baselineFightCapacity(previewPlayer(f.p), data));
  assert.equal(actual, f.heroes.slice(6).reduce((sum, h) => sum + Number(new HeroModule().heroToProto(h, data, previewPlayer(f.p)).fc), 0));
});

test('real-player default modules and persisted values match the frozen algorithm', t => {
  const f = fixture(t, 8), old = new Player(f.repo, structuredClone(f.p.row), f.p.now);
  assert.equal(computeFightCapacity(f.p, data), baselineFightCapacity(old, data));
  assert.equal(f.p.dirtyCount, old.dirtyCount);
  f.p.flush(true); const actual = f.db.all('SELECT module, data FROM role_module ORDER BY module');
  old.flush(true); assert.deepEqual(f.db.all('SELECT module, data FROM role_module ORDER BY module'), actual);
});

test('effective animal-soul power expires on the next calculation without reloading the player', t => {
  const f = fixture(t, 6);
  const without = computeFightCapacity(previewPlayer(f.p), data);
  f.p.set('animalSoul', { owned: { 3403010: { expire: 2_000_000_001, hero_id: 1, red: 0 } } });
  const active = computeFightCapacity(previewPlayer(f.p), data);
  assert.ok(active > without);
  assert.equal(active, baselineFightCapacity(previewPlayer(f.p), data));
  f.setNow(2_000_000_001);
  assert.equal(computeFightCapacity(previewPlayer(f.p), data), without);
  assert.equal(computeFightCapacity(previewPlayer(f.p), data), baselineFightCapacity(previewPlayer(f.p), data));
  assert.equal(f.p.read<any>('animalSoul').owned[3403010].expire, 2_000_000_001);
});

test('preview calculations preserve SQL, source heroes, pending dirty state and detached results', t => {
  const f = fixture(t); f.p.set('pending', { value: 42 });
  const before = { sql: f.db.all('SELECT * FROM role_module ORDER BY module'), heroes: structuredClone(f.heroes), dirty: f.p.dirtyCount };
  const view = previewPlayer(f.p), fc = computeFightCapacity(view, data);
  view.read<HeroSave>('hero')!.heroes[0].lev = 1;
  assert.equal(computeFightCapacity(previewPlayer(f.p), data), fc);
  assert.deepEqual({ sql: f.db.all('SELECT * FROM role_module ORDER BY module'), heroes: f.heroes, dirty: f.p.dirtyCount }, before);
});
