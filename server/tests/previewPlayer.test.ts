import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Player } from '../src/game/player.ts';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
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

test('validated previews check only their detached snapshot without authoritative validation side effects', () => {
  const f = source(new Map([['module', { n: 5 }]]));
  f.player.readValidated = () => { throw Error('authoritative SQL validator must not run inside a derived view'); };
  const p = previewPlayer(f.player), seen: unknown[] = [];
  const value = p.readValidated<any>('module', raw => seen.push(raw)); value.n = 7;
  assert.deepEqual(seen, [{ n: 7 }]); assert.deepEqual(f.values.get('module'), { n: 5 });
  assert.throws(() => p.readValidated('module', () => { throw Error('invalid snapshot'); }), /invalid snapshot/);
  assert.deepEqual(f.reads, ['module']);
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

function realSource(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'preview-boundary', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '真实角色', lev: 10, career: 1, sex: 1, realm: 1, gold: 0 }));
  p.set('saved', { n: 1 }); p.flush(true); p.set('pending', { n: 2 });
  const state = () => structuredClone({ row: p.row, dirty: p.dirtyCount, saved: p.read('saved'), pending: p.read('pending'),
    roles: db.all('SELECT * FROM role'), modules: db.all('SELECT * FROM role_module ORDER BY module') });
  return { p, repo, db, state };
}

test('preview updateRole rejects before changing authoritative SQL or either row', t => {
  const f = realSource(t), before = f.state(), view = previewPlayer(f.p), row = structuredClone(view.row);
  assert.throws(() => view.updateRole({ name: '预览改名', vip_lev: 13 }), /previews cannot/);
  assert.deepEqual(f.state(), before); assert.deepEqual(view.row, row);
});

test('preview saveAll rejects before marking the source clean modules dirty', t => {
  const f = realSource(t), before = f.state(), view = previewPlayer(f.p);
  assert.equal(before.dirty, 1);
  assert.throws(() => view.saveAll(), /previews cannot save/);
  assert.deepEqual(f.state(), before);
});

test('nested and overridden previews also reject inherited write and batch transfer routes', t => {
  const f = realSource(t), before = f.state(), parent = previewPlayer(f.p, { pending: { n: 100 } }), child = previewPlayer(parent);
  for (const view of [parent, child]) {
    assert.throws(() => view.updateRole({ gold: 12345 }), /previews cannot/);
    assert.throws(() => view.saveAll(), /previews cannot save/);
    assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: view, modules: { saved: { n: 999 } }, includePending: true }]), /真实角色/);
  }
  assert.deepEqual(f.state(), before); assert.deepEqual(parent.read('pending'), { n: 100 });
});

test('real players retain normal authoritative row updates and pending save behavior', t => {
  const f = realSource(t);
  f.p.updateRole({ name: '正式改名', vip_lev: 3 });
  assert.equal(f.repo.getRole(f.p.rid)!.name, '正式改名'); assert.equal(f.p.row.vip_lev, 3);
  assert.equal(f.p.saveAll(), true); assert.equal(f.p.dirtyCount, 0);
  assert.deepEqual(new Player(f.repo, f.repo.getRole(f.p.rid)!).read('pending'), { n: 2 });
});
