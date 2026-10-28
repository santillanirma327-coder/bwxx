import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Player } from '../src/game/player.ts';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';

function source(values = new Map<string, unknown>()) {
  const reads: string[] = [];
  const player = { row: { rid: 42, name: '真实来源', nested: { n: 1 } }, read(key: string) { reads.push(key); return values.get(key); } } as unknown as Player;
  return { player, values, reads };
}

test('missing modules and omitted overrides do not invoke structuredClone', t => {
  const f = source(), clone = globalThis.structuredClone, cloned: unknown[] = [];
  t.mock.method(globalThis, 'structuredClone', (value: unknown) => { cloned.push(value); return clone(value); });
  const p = previewPlayer(f.player);
  assert.equal(p.read('absent'), undefined); assert.equal(p.peek('absent'), undefined);
  assert.equal(p.read('another'), undefined);
  assert.deepEqual(cloned, [f.player.row], 'only the actual row needs a detached clone');
  assert.deepEqual(f.reads, ['absent', 'another']);
});

test('a missing module is cached only inside its view and newly saved data is visible to the next view', () => {
  const f = source(), p = previewPlayer(f.player);
  assert.equal(p.read('module'), undefined);
  f.values.set('module', { n: 2 });
  assert.equal(p.read('module'), undefined);
  assert.deepEqual(previewPlayer(f.player).read('module'), { n: 2 });
  assert.deepEqual(f.reads, ['module', 'module']);
});

test('defaults and explicit undefined overrides stay local, lazy and replaceable', () => {
  const f = source(new Map([['module', { n: 5 }]])), p = previewPlayer(f.player, { module: undefined });
  assert.equal(p.read('module'), undefined); assert.deepEqual(f.reads, []);
  let calls = 0; const init = () => { calls++; return { n: 10 }; };
  assert.deepEqual(p.get('module', init), { n: 10 }); assert.deepEqual(p.get('module', init), { n: 10 }); assert.equal(calls, 1);
  const next = { n: 20 }; p.set('module', next); next.n = 30;
  assert.deepEqual(p.read('module'), { n: 20 }); assert.deepEqual(f.values.get('module'), { n: 5 });
});

test('defined module values, nested row fields and overrides remain deeply detached', () => {
  const value: any = { list: [{ n: 1 }], date: new Date(1234) }; value.self = value;
  const f = source(new Map([['module', value]])), overrides = { override: { list: [1, 2] } }, p = previewPlayer(f.player, overrides);
  const copy = p.read<any>('module'); assert.notEqual(copy, value); assert.equal(copy.self, copy); assert.equal(copy.date.getTime(), 1234);
  copy.list[0].n = 2; (p.row as any).nested.n = 2; p.read<any>('override').list.push(3);
  assert.equal(value.list[0].n, 1); assert.equal((f.player.row as any).nested.n, 1); assert.deepEqual(overrides.override.list, [1, 2]);
  assert.equal(previewPlayer(f.player).read<any>('module').list[0].n, 1);
});

test('null, false, zero and empty text remain actual values rather than missing defaults', () => {
  const f = source(new Map<string, unknown>([['null', null], ['false', false], ['zero', 0], ['text', '']])), p = previewPlayer(f.player);
  for (const [key, expected] of f.values) assert.equal(p.get(key, () => { throw Error('not missing'); }), expected);
});

test('preview flush, transaction and notifications remain blocked or suppressed', () => {
  const f = source(), p = previewPlayer(f.player); let effects = 0;
  assert.throws(() => p.flush(), /cannot save/); assert.throws(() => p.commitMutation(() => { effects++; }), /cannot transact/);
  p.afterCommit(() => { effects++; }); p.markDirty('module'); assert.equal(effects, 0);
});
