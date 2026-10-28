import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import type { Player } from '../src/game/player.ts';
import { dgnEffectiveHero, dgnEffectiveHeroes, dgnView } from '../src/game/services/dgnState.ts';

const data = new GameData('data/config');
function fixture() {
  const heroes = Array.from({ length: 88 }, (_, i) => ({ ...createHero(105010, i + 1, 150 + i % 10, 10), stage: 6 }));
  const values: Record<string, any> = { hero: { heroes }, formation: { pos: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 } } };
  const reads = new Map<string, number>();
  const p = { lev: 220, read(key: string) { reads.set(key, (reads.get(key) ?? 0) + 1); return values[key]; } } as unknown as Player;
  return { heroes, values, reads, p };
}

test('batch growth exactly matches individual projections while sharing one roster view', () => {
  const f = fixture(), selected = f.heroes.slice(0, 6), before = structuredClone(f.values);
  const expected = selected.map(h => dgnEffectiveHero(data, f.p, h));
  f.reads.clear();
  assert.deepEqual(dgnEffectiveHeroes(data, f.p, selected), expected);
  assert.equal(f.reads.get('dgn'), 1); assert.deepEqual(f.values, before);
});

test('empty and linked-only batches never construct an unrelated dragon view', () => {
  const f = fixture();
  assert.deepEqual(dgnEffectiveHeroes(data, f.p, []), []); assert.equal(f.reads.size, 0);
  const avatar = { ...createHero(506010, 89, 1, 6), link_id: 1 };
  f.heroes[0].link_id = 89; f.heroes.push(avatar);
  const expected = dgnEffectiveHero(data, f.p, avatar); f.reads.clear();
  assert.deepEqual(dgnEffectiveHeroes(data, f.p, [avatar]), [expected]);
  assert.equal(f.reads.get('dgn'), undefined); assert.equal(expected.lev, f.heroes[0].lev);
});

test('resident and envoy growth retains slot rules and each new batch sees unsaved changes', () => {
  const f = fixture(); f.heroes[0].lev = 40;
  f.values.dgn = { status: 1, level: 330, unlock: 0, slots: { 1: { hero_id: 1, cd: 0, put_lev: 40 } } };
  const selected = f.heroes.slice(0, 6), before = structuredClone(f.values);
  const first = dgnEffectiveHeroes(data, f.p, selected);
  assert.equal(f.reads.get('dgn'), 1, 'resident equipment sharing must consume the same roster view');
  assert.deepEqual(first, selected.map(h => dgnEffectiveHero(data, f.p, h)));
  assert.ok(first[0].lev > 40); assert.deepEqual(f.values, before);
  f.values.dgn.status = 2; f.values.dgn.level = 160;
  const next = dgnEffectiveHeroes(data, f.p, selected);
  assert.deepEqual(next, selected.map(h => dgnEffectiveHero(data, f.p, h)));
  assert.equal(next[0].lev, 160);
  f.values.dgn.level = 170;
  const again = dgnEffectiveHeroes(data, f.p, selected);
  assert.equal(again[0].lev, 170); assert.equal(next[0].lev, 160);
});

test('batch projections keep per-hero clock reads for expiring animal soul attributes', () => {
  const f = fixture();
  const [id] = Object.keys(data.sheet('animal_soul_data', '2'));
  f.values.animalSoul = { owned: { [id]: { expire: 2_000_000_001, hero_id: 1, red: 0 } } };
  let now = 2_000_000_000;
  Object.defineProperty(f.p, 'now', { value: () => now++ });
  const selected = f.heroes.slice(0, 3);
  const expected = selected.map(h => dgnEffectiveHero(data, f.p, h));
  const calls = now - 2_000_000_000; now = 2_000_000_000;
  assert.deepEqual(dgnEffectiveHeroes(data, f.p, selected), expected);
  assert.equal(now - 2_000_000_000, calls);
});

test('envoy selection retains descending levels, ascending ids and duplicate first-winner behavior', () => {
  const f = fixture();
  f.values.hero.heroes = [
    { ...createHero(105010, 1, 160, 10) }, { ...createHero(105010, 1, 170, 10) },
    { ...createHero(105010, 2, 170, 10) }, { ...createHero(105010, 3, 170, 10) },
    { ...createHero(105010, 4, 160, 10) }, { ...createHero(105010, 5, 150, 10) },
    { ...createHero(105010, 6, 140, 10) },
  ];
  const before = structuredClone(f.values), view = dgnView(data, f.p);
  assert.deepEqual(view.envoys.map(e => e.hero_id), [1, 2, 3, 4, 5, 6]);
  assert.equal(view.level, 140); assert.deepEqual(f.values, before);
});

test('each batch re-reads in-place configuration edits and does not retain failed projections', () => {
  const f = fixture(), local = new GameData('data/config');
  f.heroes.length = 8; f.heroes.forEach((h, i) => { h.lev = 40 + i * 10; });
  f.values.dgn = { status: 1, level: 330, unlock: 0, slots: { 1: { hero_id: 1, cd: 0, put_lev: 40 } } };
  const first = dgnEffectiveHeroes(local, f.p, [f.heroes[0]]);
  assert.equal(first[0].lev, 60);
  const count = local.record<any>('dragon_vein_data', 'base', 'envoy_num')!;
  count.val = 3;
  assert.equal(dgnEffectiveHeroes(local, f.p, [f.heroes[0]])[0].lev, 90);
  assert.equal(first[0].lev, 60);
  count.val = 0;
  assert.throws(() => dgnEffectiveHeroes(local, f.p, [f.heroes[0]]), /龙脉基础配置无效/);
  count.val = 6;
  assert.equal(dgnEffectiveHeroes(local, f.p, [f.heroes[0]])[0].lev, 60);
});
