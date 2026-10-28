import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';

function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'read-many', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '批量读取', lev: 1, career: 1, sex: 1, realm: 1, gold: 0 }));
  const state = () => ({ dirty: p.dirtyCount, sql: db.all('SELECT * FROM role_module ORDER BY module') });
  return { db, repo, p, state };
}

test('batched reads preserve cache-first pending values and issue one SQL query for uncached modules', t => {
  const f = fixture(t); f.repo.saveModule(f.p.rid, 'saved', { n: 1 }); f.repo.saveModule(f.p.rid, 'pending', { n: 2 });
  f.p.set('pending', { n: 3 }); const before = f.state(), all = f.db.all.bind(f.db); let queries = 0;
  f.db.all = ((sql: string, ...args: unknown[]) => { if (sql.includes('role_module')) queries++; return all(sql, ...args); }) as typeof f.db.all;
  const values = f.p.readMany(['pending', 'saved', 'absent', 'saved']);
  assert.deepEqual([...values], [['pending', { n: 3 }], ['saved', { n: 1 }], ['absent', undefined]]);
  assert.equal(queries, 1); assert.equal(values.get('pending'), f.p.read('pending'));
  assert.equal(values.get('saved'), f.p.read('saved')); assert.equal(f.p.peek('absent'), undefined);
  assert.deepEqual(f.state(), before);
});

test('absence and corrupt JSON are not cached across batch reads or ordinary reads', t => {
  const f = fixture(t);
  f.db.run('INSERT INTO role_module VALUES (?,?,?,?)', f.p.rid, 'broken', '{invalid', 1);
  assert.deepEqual([...f.p.readMany(['new', 'broken'])], [['new', undefined], ['broken', undefined]]);
  assert.equal(f.p.dirtyCount, 0);
  f.repo.saveModule(f.p.rid, 'new', { n: 1 }); f.repo.saveModule(f.p.rid, 'broken', { n: 2 });
  assert.deepEqual(f.p.readMany(['new', 'broken']).get('new'), { n: 1 });
  assert.deepEqual(f.p.read('broken'), { n: 2 }); assert.equal(f.p.dirtyCount, 0);
});

test('batch values match ordinary read null, false, zero and empty-string semantics', t => {
  const f = fixture(t), values = new Map<string, unknown>([['null', null], ['false', false], ['zero', 0], ['empty', '']]);
  for (const [key, value] of values) f.repo.saveModule(f.p.rid, key, value);
  const ordinary = new Player(f.repo, structuredClone(f.p.row));
  const batch = f.p.readMany([...values.keys()]);
  for (const [key] of values) assert.equal(batch.get(key), ordinary.read(key));
  assert.equal(f.p.peek('null'), undefined); assert.equal(f.p.dirtyCount, 0);
});

test('batch queries parameterize unusual module names and remain scoped to one player', t => {
  const f = fixture(t), key = "module'); DELETE FROM role_module; --";
  f.repo.saveModule(f.p.rid, key, { n: 7 }); f.repo.saveModule(f.p.rid + 1, 'foreign', { n: 8 });
  assert.deepEqual([...f.p.readMany([key, 'foreign'])], [[key, { n: 7 }], ['foreign', undefined]]);
  assert.equal(f.db.get<any>('SELECT count(*) n FROM role_module')!.n, 2);
});

test('empty and already cached requests perform no SQL and failures preserve existing cache and pending state', t => {
  const f = fixture(t); f.p.set('pending', { n: 1 }); const before = f.state();
  f.db.all = (() => { throw Error('injected read failure'); }) as typeof f.db.all;
  assert.deepEqual([...f.p.readMany([])], []);
  assert.deepEqual([...f.p.readMany(['pending'])], [['pending', { n: 1 }]]);
  assert.throws(() => f.p.readMany(['pending', 'missing']), /injected read failure/);
  assert.equal(f.p.dirtyCount, before.dirty); assert.deepEqual(f.p.read('pending'), { n: 1 });
  assert.equal(f.p.peek('missing'), undefined);
});

test('preview batches use detached overrides and defaults instead of inherited live player cache', t => {
  const f = fixture(t); f.p.set('pending', { n: 1 }); const before = f.state();
  const view = previewPlayer(f.p, { pending: { n: 10 }, absent: undefined });
  view.get('local', () => ({ n: 20 })); const batch = view.readMany(['pending', 'local', 'absent']);
  assert.deepEqual([...batch], [['pending', { n: 10 }], ['local', { n: 20 }], ['absent', undefined]]);
  (batch.get('pending') as any).n = 99; assert.equal(view.read<any>('pending').n, 99);
  assert.deepEqual(f.state(), before); assert.equal(f.p.peek('local'), undefined);
  const child = previewPlayer(view); (child.readMany(['pending']).get('pending') as any).n = 100;
  assert.equal(view.read<any>('pending').n, 99); assert.deepEqual(f.state(), before);
});

test('large batches bound query parameters and preserve valid neighbors of corrupt JSON', t => {
  const f = fixture(t), keys = Array.from({ length: 130 }, (_, i) => 'module-' + i);
  for (const [i, key] of keys.entries()) f.repo.saveModule(f.p.rid, key, { i });
  f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, keys[64]);
  const all = f.db.all.bind(f.db), sizes: number[] = [];
  f.db.all = ((sql: string, ...args: unknown[]) => { sizes.push(args.length - 1); return all(sql, ...args); }) as typeof f.db.all;
  const values = f.p.readMany([...keys, keys[0]]);
  assert.deepEqual(sizes, [64, 64, 2]); assert.deepEqual([...values.keys()], keys);
  for (const [i, key] of keys.entries()) assert.deepEqual(values.get(key), i === 64 ? undefined : { i });
  assert.equal(f.p.dirtyCount, 0);
});

test('failure in a later batch installs no partially fetched values in the player cache', t => {
  const f = fixture(t), keys = Array.from({ length: 65 }, (_, i) => 'module-' + i);
  f.repo.saveModule(f.p.rid, keys[0], { n: 1 }); f.p.set('pending', { n: 2 });
  const all = f.db.all.bind(f.db); let queries = 0;
  f.db.all = ((sql: string, ...args: unknown[]) => { if (++queries === 2) throw Error('second batch failed'); return all(sql, ...args); }) as typeof f.db.all;
  assert.throws(() => f.p.readMany(['pending', ...keys]), /second batch failed/);
  assert.equal(f.p.peek(keys[0]), undefined); assert.equal(f.p.dirtyCount, 1);
  assert.deepEqual(f.p.peek('pending'), { n: 2 });
  f.repo.saveModule(f.p.rid, keys[0], { n: 3 });
  assert.deepEqual(f.p.readMany(keys).get(keys[0]), { n: 3 });
});

test('explicit preview batches exclude overrides, stay lazy and isolate nested values', t => {
  const f = fixture(t); f.repo.saveModule(f.p.rid, 'saved', { nested: { n: 1 } });
  const load = f.repo.loadModules.bind(f.repo), requests: string[][] = [];
  f.repo.loadModules = (rid, keys) => { requests.push([...keys]); return load(rid, keys); };
  const view = previewPlayer(f.p, { overridden: { n: 8 }, absent: undefined }, ['saved', 'overridden', 'absent']);
  assert.deepEqual(view.read('overridden'), { n: 8 }); assert.deepEqual(requests, []);
  assert.deepEqual(view.read('saved'), { nested: { n: 1 } }); assert.deepEqual(requests, [['saved']]);
  const child = previewPlayer(view, undefined, ['saved', 'overridden', 'absent']);
  child.read<any>('saved').nested.n = 99;
  assert.equal(view.read<any>('saved').nested.n, 1); assert.equal(f.p.read<any>('saved').nested.n, 1);
  assert.equal(child.read('absent'), undefined); assert.deepEqual(requests, [['saved']]);
  assert.equal(f.p.peek('overridden'), undefined); assert.equal(f.p.dirtyCount, 0);
});
