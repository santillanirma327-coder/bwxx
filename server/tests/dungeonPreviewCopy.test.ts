import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';
import type { Player } from '../src/game/player.ts';

function view(value: unknown, key = 'dungeon') {
  return previewPlayer({ row: { rid: 42 }, read: () => value } as unknown as Player).read<any>(key);
}
test('plain large dungeon graphs clone once without native serialization or shared records', t => {
  const save = { his: Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [1010001 + i,
    { count: 1, dungeon_id: 1010001 + i, first_time: 1700000000, is_pass_award: 1 }])), trial: { best: 1000, passed: [1, 2] } };
  const native = structuredClone, expected = native(save); let calls = 0;
  t.mock.method(globalThis, 'structuredClone', (v: unknown) => { calls++; return native(v); });
  const copy = view(save); assert.deepEqual(copy, expected); assert.equal(calls, 0);
  copy.his[1010001].count = 99; copy.trial.passed.push(3);
  assert.equal(save.his[1010001].count, 1); assert.deepEqual(save.trial.passed, [1, 2]);
});
test('cycles, aliases, null prototypes and sparse arrays take the plain graph path', t => {
  const shared = Object.assign(Object.create(null), { n: -0, nan: NaN, inf: Infinity, undef: undefined, big: 1n });
  const array: any = new Array(8); array[3] = shared; array.extra = shared;
  const save: any = { shared, other: shared, array }; save.self = save;
  Object.defineProperty(save, 'hidden', { value: () => {}, enumerable: false });
  save[Symbol('ignored')] = () => {};
  const expected = structuredClone(save);
  t.mock.method(globalThis, 'structuredClone', () => { throw Error('unexpected native clone'); });
  const copy = view(save); assert.deepEqual(copy, expected);
  assert.equal(copy.self, copy); assert.equal(copy.shared, copy.other);
  assert.equal(copy.array[3], copy.shared); assert.equal(copy.array.extra, copy.shared);
  assert.equal(0 in copy.array, false); assert.equal(copy.array.length, 8);
  assert.equal(Object.getPrototypeOf(copy), Object.prototype); assert.equal(({} as any).safe, undefined);
});

test('special prototype keys remain own data without prototype pollution', () => {
  const save: any = { nested: { n: 1 } };
  Object.defineProperty(save.nested, '__proto__', { value: { safe: true }, enumerable: true });
  const copy = view(save); assert.deepEqual(copy, structuredClone(save));
  assert.ok(Object.hasOwn(copy.nested, '__proto__'));
  assert.equal(Object.getPrototypeOf(copy.nested), Object.prototype); assert.equal(({} as any).safe, undefined);
});
test('getter fallback preserves exactly one read and mutation order across the whole graph', () => {
  const make = () => { const seen: string[] = [], nested: any = { x: 1 }, save: any = { nested };
    Object.defineProperty(nested, 'a', { enumerable: true, get() { seen.push('a'); save.later = 9; return { n: 2 }; } });
    save.later = 1; return { save, seen }; };
  const a = make(), b = make(); assert.deepEqual(view(a.save), structuredClone(b.save));
  assert.deepEqual(a.seen, ['a']); assert.deepEqual(a.seen, b.seen);
});
test('special builtins and deeply nested values retain native fallback and shared aliases', () => {
  const nested: any = {}; let cur = nested; for (let n = 0; n < 100; n++) cur = cur.child = {};
  const date = new Date(1234), buffer = new Uint8Array([1, 2, 3]);
  for (const save of [{ date, again: date }, { map: new Map([[1, { n: 2 }]]), set: new Set([1, 2]) },
    { buffer, same: buffer }, { nested }, { custom: Object.assign(Object.create({ inherited: 1 }), { n: 2 }) }]) {
    assert.deepEqual(view(save), structuredClone(save));
  }
});
test('uncloneable values reject and previews never retain a partial failed clone', () => {
  for (const bad of [() => {}, Symbol('bad'), new Proxy({ n: 1 }, {})]) {
    assert.throws(() => view({ good: { n: 1 }, bad }), { name: 'DataCloneError' });
  }
  const save: any = { good: { n: 1 }, bad: () => {} };
  const p = previewPlayer({ row: { rid: 42 }, read: () => save } as unknown as Player);
  assert.throws(() => p.read('dungeon'), { name: 'DataCloneError' });
  delete save.bad; save.good.n = 2; assert.deepEqual(p.read('dungeon'), save);
});
test('other modules and explicit overrides keep their original native cloning path', t => {
  const native = structuredClone, save = { n: { x: 1 } }, seen: unknown[] = [];
  t.mock.method(globalThis, 'structuredClone', (v: unknown) => { seen.push(v); return native(v); });
  const copy = view(save, 'hero'); assert.deepEqual(copy, save); assert.ok(seen.includes(save));
  const p = previewPlayer({ row: { rid: 42 }, read() {} } as unknown as Player, { dungeon: save });
  assert.notEqual(p.read('dungeon'), save); p.set('dungeon', save); assert.ok(seen.includes(save));
});
