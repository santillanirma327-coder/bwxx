import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule } from '../src/game/modules/achieve.ts';
import { ArenaModule, getArenaSave } from '../src/game/modules/arena.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const originalArena = () => ({ point: 1500, total_count: 1, free_count: 3, buy_count: 0, seed: 1, logs: [], metadata: { keep: 'arena' } });
const cases = [{ key: 'arena', id: 1501, original: originalArena, bad: ['{broken', 'null', '[]', '{"point":-1}', '{"point":"1500"}', '{"point":1.5}', '{"point":null}', '{"point":9007199254740992}', '{"total_count":-1}', '{"total_count":"1"}', '{"total_count":1.5}', '{"total_count":null}', '{"total_count":9007199254740992}'] }];
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'achieve-sources', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '成就来源', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  p.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }); p.set('formation', { pos: {} });
  p.set('wallet', { res: {} }); p.set('bag', { items: [], next_id: 1000 }); p.set('achieve', { entries: {}, snapshot_version: 3, metadata: { keep: 'claims' } });
  p.set('arena', originalArena());
  const packets: any[] = [], handlers = new Map<number, any>(), module = new AchieveModule();
  const session: any = { player: p, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, getOnline: () => session, log: { info() {}, error() {}, warn() {} } };
  session.world = world; module.register({ on: (cmd, h) => handlers.set(cmd, h) }); module.onEnter({ session, world } as any);
  assert.ok(p.flush(true)); packets.length = 0;
  const call = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(r => r.cmd === cmd)?.payload; };
  const sql = () => db.all('SELECT * FROM role_module ORDER BY module');
  const corrupt = (key: string, raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, key);
  return { db, repo, module, world, session, packets, call, sql, corrupt, get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; }
  };
}

for (const c of cases) for (const raw of c.bad) for (const source of ['warm-sql', 'cold-sql', 'pending']) {
  if (source === 'pending' && raw === '{broken') continue;
  for (const cmd of [12501, 12503]) test(`achievement source ${c.key} ${cmd} preserves ${source} ${raw}`, t => {
    const f = fixture(t); if (source === 'pending') f.p.set(c.key, JSON.parse(raw)); else { f.corrupt(c.key, raw); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), cache = structuredClone(f.p.peek(c.key)), dirty = f.p.dirtyCount;
    assert.doesNotThrow(() => { const response = f.call(cmd, { id: c.id });
      if (cmd === 12503) assert.equal(response.res, 0);
      else { assert.equal(response.achieve_list.length, 397); assert.ok(response.achieve_list.every((r: any) => r.status === 0 && r.progress === 0)); }
    });
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek(c.key), cache); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(p => [17021, 12011, 12502].includes(p.cmd)));
    if (cache !== undefined) { f.p.markDirty(c.key); assert.equal(f.p.flush(true), false); }
    else assert.throws(() => f.repo.saveModule(f.p.rid, c.key, c.original()));
    assert.deepEqual(f.sql(), before);
  });
}

for (const c of cases) for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test(`source ${c.key} background ${mode} retains bad SQL and exact pending repair`, t => {
  const f = fixture(t), pending: any = f.p.read(c.key); pending.metadata.pending = 8; f.p.markDirty(c.key); f.p.set('unrelated', { pending: 8 });
  f.corrupt(c.key, '{broken'); const before = f.sql(), expected = structuredClone(pending);
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => { f.p.set('wallet', { res: { '-3': 9 } }); }));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, c.key, expected));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read(c.key), expected); f.corrupt(c.key, JSON.stringify(c.original())); assert.ok(f.p.flush(true));
  assert.deepEqual(f.repo.loadModule(f.p.rid, c.key, undefined), expected); assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 8 });
});

for (const c of cases) test(`cold login and SQL repair retain ${c.key} qualification for one complete original award`, t => {
  const f = fixture(t); f.corrupt(c.key, '{broken'); f.cold(); const before = f.sql();
  assert.doesNotThrow(() => f.module.onEnter({ session: f.session, world: f.world } as any)); assert.deepEqual(f.sql(), before); assert.equal(f.p.peek(c.key), undefined);
  assert.equal(f.call(12503, { id: c.id }).res, 0); f.corrupt(c.key, JSON.stringify(c.original()));
  assert.equal(f.call(12503, { id: c.id }).res, 1); assert.equal(f.repo.loadModule<any>(f.p.rid, 'achieve', undefined).entries[c.id].status, 2);
  assert.deepEqual(f.p.read<any>(c.key).metadata, c.original().metadata); f.cold(); assert.equal(f.call(12503, { id: c.id }).res, 0);
});

for (const warm of [true, false]) test(`arena getter protects actual source before week/day migration, warm=${warm}`, t => {
  const f = fixture(t); f.corrupt('arena', '{broken'); if (!warm) f.cold();
  const before = f.sql(), cache = structuredClone(f.p.peek('arena')), dirty = f.p.dirtyCount;
  assert.throws(() => getArenaSave(f.p)); assert.deepEqual(f.sql(), before);
  assert.deepEqual(f.p.peek('arena'), cache); assert.equal(f.p.dirtyCount, dirty);
});
test('independent arena getter installs validation on the owning repository', t => {
  const f = fixture(t), repo = new Repo(f.db), p = new Player(repo, repo.getRole(f.p.rid)!);
  f.corrupt('arena', '{broken'); assert.throws(() => getArenaSave(p)); p.set('arena', originalArena()); assert.equal(p.flush(true), false);
  f.corrupt('arena', JSON.stringify(originalArena())); assert.ok(p.flush(true));
});
for (const id of [1501, 2501]) test(`real damaged participation source refuses score/rank claim ${id}, repair grants original award once`, t => {
  const f = fixture(t); f.world.rankEntries = () => [{ player: f.p, arenaPoint: 1500 }];
  assert.equal(f.call(12501).achieve_list.find((r: any) => r.id === id).status, 1);
  f.corrupt('arena', '{broken'); const before = f.sql(); assert.equal(f.call(12503, { id }).res, 0); assert.deepEqual(f.sql(), before);
  f.corrupt('arena', JSON.stringify(originalArena())); assert.equal(f.call(12503, { id }).res, 1);
  assert.deepEqual(f.p.read<any>('wallet').res, { '-3': 100, '-2': 100000 }); f.cold(); assert.equal(f.call(12503, { id }).res, 0);
});
test('legacy missing score/participation and zero score remain valid without inventing eligibility', t => {
  const f = fixture(t); f.corrupt('arena', JSON.stringify({ point: 0, metadata: { keep: 'legacy' } }));
  f.repo.saveModule(f.p.rid, 'achieve', { entries: {}, snapshot_version: 3 }); f.cold(); f.world.rankEntries = () => [{ player: f.p, arenaPoint: 0 }];
  for (const id of [1501,2501]) assert.equal(f.call(12501).achieve_list.find((r: any) => r.id === id).status, 0);
  assert.deepEqual(getArenaSave(f.p), { point: 0, metadata: { keep: 'legacy' } });
});