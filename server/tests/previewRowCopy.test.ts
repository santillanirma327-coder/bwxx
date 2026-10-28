import assert from 'node:assert/strict';
import { test } from 'node:test';
import { types } from 'node:util';
import type { Player } from '../src/game/player.ts';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';

function player(row: unknown): Player { return { row, read() {} } as unknown as Player; }

test('plain scalar database rows avoid serialization and retain every own enumerable value', t => {
  const row = { rid: 42, name: '主表', zero: 0, negativeZero: -0, nan: NaN, infinity: Infinity,
    yes: true, no: false, nullable: null, missing: undefined, large: 9007199254740993n };
  const clone = globalThis.structuredClone; let calls = 0;
  const expected = clone(row);
  t.mock.method(globalThis, 'structuredClone', (v: unknown) => { calls++; return clone(v); });
  const view = previewPlayer(player(row));
  assert.deepEqual(view.row, expected); assert.notEqual(view.row, row); assert.equal(calls, 0);
  view.row.name = '本地修改'; assert.equal(row.name, '主表');
});

test('null-prototype rows and hidden or symbol fields follow native structuredClone shape', t => {
  const row = Object.assign(Object.create(null), { rid: 42, name: '无原型' });
  Object.defineProperty(row, 'hidden', { value: { n: 1 }, enumerable: false });
  row[Symbol('ignored')] = () => {};
  const clone = globalThis.structuredClone, expected = clone(row); let calls = 0;
  t.mock.method(globalThis, 'structuredClone', (v: unknown) => { calls++; return clone(v); });
  const actual = previewPlayer(player(row)).row;
  assert.deepEqual(actual, expected); assert.equal(Object.getPrototypeOf(actual), Object.prototype);
  assert.equal(calls, 0);
});

test('nested and cyclic row extensions still use a complete detached native clone', () => {
  const row: any = { rid: 42, nested: { list: [1], when: new Date(1234) } }; row.self = row;
  const actual: any = previewPlayer(player(row)).row;
  assert.deepEqual(actual, structuredClone(row)); assert.equal(actual.self, actual);
  actual.nested.list.push(2); actual.nested.when.setTime(5678);
  assert.deepEqual(row.nested.list, [1]); assert.equal(row.nested.when.getTime(), 1234);
});

test('accessors retain one native read and its original ordering and side effects', () => {
  const make = () => { const seen: string[] = [], row: any = { rid: 42 };
    Object.defineProperty(row, 'a', { enumerable: true, get() { seen.push('a'); row.rid = 99; return { n: 1 }; } });
    Object.defineProperty(row, 'b', { enumerable: true, get() { seen.push('b'); return row.rid; } });
    return { row, seen }; };
  const expected = make(), actual = make();
  assert.deepEqual(previewPlayer(player(actual.row)).row, structuredClone(expected.row));
  assert.deepEqual(actual.seen, expected.seen); assert.deepEqual(actual.seen, ['a', 'b']);
});

test('special prototype keys and custom row prototypes preserve native output semantics', () => {
  const dangerous = JSON.parse('{"rid":42,"__proto__":{"polluted":true}}');
  for (const row of [dangerous, Object.assign(Object.create({ inherited: 1 }), { rid: 42 }), [1, 2], new Date(5678)]) {
    const actual = previewPlayer(player(row)).row;
    assert.deepEqual(actual, structuredClone(row)); assert.equal(({} as any).polluted, undefined);
  }
});

test('proxies and uncloneable row fields retain native rejection rather than leaking references', () => {
  const proxy = new Proxy({ rid: 42 }, {}); assert.ok(types.isProxy(proxy));
  for (const row of [proxy, { rid: 42, fn() {} }, { rid: 42, token: Symbol('private') }]) {
    assert.throws(() => previewPlayer(player(row)), { name: 'DataCloneError' });
  }
});
