import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clonePlainSave } from '../src/game/services/clonePlainSave.ts';

test('plain clone preserves every scalar at the root, object leaves and sparse array leaves', () => {
  const scalars = [undefined, null, false, true, '', '中文', 0, -0, NaN, Infinity, -Infinity, 1.25, 4n];
  for (const value of scalars) assert.ok(Object.is(clonePlainSave(value), value));
  const sparse = new Array(18);
  scalars.forEach((value, i) => { sparse[i + 2] = value; });
  const source = { values: Object.fromEntries(scalars.map((v, i) => [String(i), v])), sparse };
  const copy = clonePlainSave(source);
  assert.deepEqual(copy, structuredClone(source));
  assert.notEqual(copy.values, source.values); assert.notEqual(copy.sparse, sparse);
  assert.equal(0 in copy.sparse, false); assert.equal(2 in copy.sparse, true);
});

test('scalar fast path still preserves shared object identity and cycles in mixed graphs', () => {
  const shared = { n: 42, zero: -0 }, source: any = { a: shared, b: shared, list: [shared, null, 1] };
  source.self = source; source.list.push(source);
  const copy = clonePlainSave(source);
  assert.deepEqual(copy, structuredClone(source));
  assert.equal(copy.a, copy.b); assert.equal(copy.a, copy.list[0]);
  assert.equal(copy.self, copy); assert.equal(copy.list[3], copy);
  copy.a.n++; assert.equal(shared.n, 42);
});

test('uncloneable scalar leaves fall back to native errors at all graph depths', () => {
  for (const value of [Symbol('invalid'), () => 1]) for (const source of [value, { value }, [1, { value }]]) {
    assert.throws(() => clonePlainSave(source), { name: 'DataCloneError' });
  }
  const ignored = { n: 1, [Symbol('ignored')]: Symbol('ignored value') };
  Object.defineProperty(ignored, 'hidden', { value: () => 1 });
  assert.deepEqual(clonePlainSave(ignored), { n: 1 });
});

test('a late getter restarts the whole mixed graph exactly once and preserves native mutation order', () => {
  const run = (clone: typeof structuredClone) => {
    let reads = 0;
    const source: any = { scalar: 1, earlier: { n: 2 } };
    Object.defineProperty(source, 'getter', { enumerable: true, get() {
      reads++; source.earlier.n = 99; source.later.n = 100; return source.earlier;
    } });
    source.later = { n: 3 };
    const result = clone(source);
    return { reads, result, aliases: result.earlier === result.getter };
  };
  assert.deepEqual(run(clonePlainSave), run(structuredClone));
});

test('exotic leaves, prototype keys and excessive depth retain native graph semantics', () => {
  const shared = { x: 1 }, source: any = { scalar: 1, date: new Date(5), map: new Map([[shared, shared]]) };
  source.shared = shared;
  Object.defineProperty(source, '__proto__', { value: { n: 8 }, enumerable: true });
  assert.deepEqual(clonePlainSave(source), structuredClone(source));
  let deep: any = { n: -0 };
  for (let i = 0; i < 70; i++) deep = { next: deep, n: i };
  assert.deepEqual(clonePlainSave(deep), structuredClone(deep));
  assert.throws(() => clonePlainSave({ scalar: 1, proxy: new Proxy({}, {}) }), { name: 'DataCloneError' });
});
