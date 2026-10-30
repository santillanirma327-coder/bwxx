import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {HeroModule, createHero} from '../src/game/modules/hero.ts';
import {createHeroRosterProjection} from '../src/game/services/heroRosterProjection.ts';
import {dgnEffectiveHero} from '../src/game/services/dgnState.ts';
import {heroFightCapacity, heroFightCapacityFromAttributes, heroAttrs, attrMapToList} from '../src/game/services/fighting.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';

const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db);
  t.after(() => db.close());
  const account = repo.findOrCreateAccount({account: 'roster-projection', zoneId: 1});
  const player = new Player(repo, repo.createRole({accountId: account.id, zoneId: 1, name: '列表投影', lev: 220, career: 1, sex: 1, realm: 1, gold: 0}));
  player.set('hero', {heroes: Array.from({length: 88}, (_, i) => createHero([105010, 205010, 305010, 405010, 105020, 205020][i % 6], i + 1, 150, 10)), next_id: 89, max_num: 100, buy_count: 0});
  player.set('formation', {pos: {1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6}});
  player.flush(true);
  return {db, repo, player};
}

test('shared88-hero response matches independent native rows exactly and observes direct changes on the next response', t => {
  const f = fixture(t), module = new HeroModule();
  const response = () => {let packet: any; module.pushList({player: previewPlayer(f.player), world: {deps: {data}}, send: (cmd: number, value: unknown) => {if (cmd === 20000) packet = value;}} as never, false); return packet;};
  const expected = f.player.read<any>('hero').heroes.map((hero: any) => module.heroToProto(hero, data, previewPlayer(f.player)));
  const before = f.db.all('SELECT * FROM role_module ORDER BY module');
  assert.deepEqual(response().list, expected);
  f.player.read<any>('hero').heroes[0].lev = 200;
  const next = response(); assert.ok(Number(next.list[0].fc) > Number(expected[0].fc));
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), before);
});

test('dragon roster and global handbook reads are bounded per response rather than per hero', t => {
  const f = fixture(t), view = previewPlayer(f.player), read = view.read.bind(view), counts = new Map<string, number>();
  view.read = ((key: string) => {counts.set(key, (counts.get(key) ?? 0) + 1); return read(key);}) as Player['read'];
  const get = view.get.bind(view);
  view.get = ((key: string, factory: () => unknown) => {counts.set('get:' + key, (counts.get('get:' + key) ?? 0) + 1); return get(key, factory);}) as Player['get'];
  const projection = createHeroRosterProjection(data, view), module = new HeroModule();
  for (const hero of f.player.read<any>('hero').heroes) module.heroToProto(hero, data, view, projection);
  assert.equal(counts.get('dgn'), 1);
  assert.equal(counts.get('horse'), 1); assert.equal(counts.get('rune'), 1); assert.equal(counts.get('get:rune') ?? 0, 0); assert.equal(counts.get('soulBook'), 1);
});

test('roster sharing retains per-hero title expiry and does not cache between responses', t => {
  const f = fixture(t), module = new HeroModule(); let now = 2_000_000_000;
  Object.defineProperty(f.player, 'now', {value: () => now});
  f.player.set('title', {owned: {3000001: {expire: now + 1, permanent: false}}});
  const view = previewPlayer(f.player), projection = createHeroRosterProjection(data, view), hero = f.player.read<any>('hero').heroes[0];
  const first = module.heroToProto(hero, data, view, projection); now++;
  const next = module.heroToProto(hero, data, view, projection);
  assert.ok(Number(next.fc) < Number(first.fc));
});

test('active dragon residents keep independent rows and exact direct projection results', t => {
  const f = fixture(t), module = new HeroModule();
  f.player.set('dgn', {status: 2, level: 200, unlock: 1, slots: {1: {hero_id: 1, cd: 0, put_lev: 150}, 6: {hero_id: 7, cd: 0, put_lev: 150}, 7: {hero_id: 8, cd: 0, put_lev: 150}}});
  const view = previewPlayer(f.player), projection = createHeroRosterProjection(data, view);
  for (const hero of f.player.read<any>('hero').heroes.slice(0, 9))
    assert.deepEqual(module.heroToProto(hero, data, view, projection), module.heroToProto(hero, data, previewPlayer(f.player)));
});

test('power from an existing attribute snapshot matches the complete original formula including fixed bonuses', t => {
  const f = fixture(t);
  for (const source of f.player.read<any>('hero').heroes.slice(0, 6)) {
    const hero = {...dgnEffectiveHero(data, previewPlayer(f.player), source), extraFcBonus: 9876};
    const base = data.record<any>('hero_data', 'heroBase', hero.base_id);
    assert.equal(heroFightCapacityFromAttributes(data, hero, base, attrMapToList(heroAttrs(data, hero, base))), heroFightCapacity(data, hero, base));
  }
});
