import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHero } from '../src/game/modules/hero.ts';
import type { Player } from '../src/game/player.ts';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';

const source = (save: unknown) => ({ row: { rid: 42 }, read: () => save } as unknown as Player);
function roster() {
  return { heroes: Array.from({ length: 88 }, (_, i) => ({
    ...createHero(105010, i + 1, 150, 10), stage: 6,
    eqm_list: [{ id: i + 1000, base_id: 5001010, pos: 1, exattr: [{ type: 1, value: i }] }],
    seal_list: [{ id: i + 2000, base_id: 1, pos: 2, exattr: [] }],
  })), next_id: 89, max_num: 100, buy_count: 0 };
}

test('88-hero preview preserves the full save graph without native serialization', t => {
  const saved = roster(), expected = structuredClone(saved), p = source(saved);
  let nativeCalls = 0; const native = structuredClone;
  t.mock.method(globalThis, 'structuredClone', (value: unknown) => { nativeCalls++; return native(value); });
  const v = previewPlayer(p), copy = v.read<any>('hero');
  assert.deepEqual(copy, expected); assert.equal(nativeCalls, 0);
  assert.equal(copy, v.read('hero')); assert.equal(copy, v.readMany(['hero']).get('hero'));
  copy.heroes[0].eqm_list[0].exattr[0].value = -1;
  copy.heroes[87].seal_list.push({ id: 1 }); copy.heroes.splice(1, 1);
  assert.deepEqual(saved, expected, 'nested equipment, seals and roster must remain authoritative');
});

test('new hero previews observe direct unsaved growth without sharing earlier views', () => {
  const saved = roster(), p = source(saved), first = previewPlayer(p).read<any>('hero');
  saved.heroes[0].lev = 151;
  saved.heroes[87].eqm_list[0].exattr[0].value = 999;
  const next = previewPlayer(p).read<any>('hero');
  assert.equal(next.heroes[0].lev, 151); assert.equal(first.heroes[0].lev, 150);
  assert.equal(next.heroes[87].eqm_list[0].exattr[0].value, 999);
  assert.equal(first.heroes[87].eqm_list[0].exattr[0].value, 87);
  next.heroes[0].lev = 1; assert.equal(saved.heroes[0].lev, 151);
});

test('hero accessors and uncloneable extensions preserve root fallback and retry', () => {
  const make = () => {
    const saved: any = { heroes: [{ lev: 150 }], later: 1 }; let calls = 0;
    Object.defineProperty(saved.heroes[0], 'star', { enumerable: true, get() { calls++; saved.later++; return 10; } });
    return { saved, calls: () => calls };
  };
  const a = make(), b = make();
  assert.deepEqual(previewPlayer(source(a.saved)).read('hero'), structuredClone(b.saved));
  assert.equal(a.calls(), 1); assert.equal(b.calls(), 1);
  const saved: any = { heroes: [{ lev: 150 }], bad: new Proxy({}, {}) }, v = previewPlayer(source(saved));
  assert.throws(() => v.read('hero'), { name: 'DataCloneError' });
  delete saved.bad; saved.heroes[0].lev = 151;
  assert.deepEqual(v.read('hero'), saved); assert.notEqual(v.read('hero'), saved);
});

test('explicit hero overrides and view.set retain native copy boundaries', t => {
  const saved = roster(), native = structuredClone, seen: unknown[] = [];
  t.mock.method(globalThis, 'structuredClone', (value: unknown) => { seen.push(value); return native(value); });
  const overrides = { hero: saved }, v = previewPlayer(source(saved), overrides);
  assert.ok(seen.includes(overrides)); assert.deepEqual(v.read('hero'), saved);
  v.set('hero', saved); assert.ok(seen.includes(saved));
  const copy = v.read<any>('hero'); copy.heroes[0].lev = 1;
  assert.equal(saved.heroes[0].lev, 150);
});
