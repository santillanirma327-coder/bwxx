import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule } from '../src/game/modules/achieve.ts';
import { AdventureModule, getAdvSave } from '../src/game/modules/adventure.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const originalAdv = () => ({ layer: 10, bestLayer: 10, metadata: { keep: 'adventure' } });
const cases = [{ key: 'adv', id: 3601, original: originalAdv, bad: ['{broken', 'null', '[]', '{"layer":0}', '{"layer":-1}', '{"layer":"10"}', '{"layer":1.5}', '{"layer":null}', '{"bestLayer":0}', '{"bestLayer":-1}', '{"bestLayer":"10"}', '{"bestLayer":1.5}', '{"bestLayer":null}', '{"bestLayer":9007199254740992}'] }];
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'achieve-sources', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '成就来源', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  p.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }); p.set('formation', { pos: {} });
  p.set('wallet', { res: {} }); p.set('bag', { items: [], next_id: 1000 }); p.set('achieve', { entries: {}, snapshot_version: 3, metadata: { keep: 'claims' } });
  p.set('adv', originalAdv());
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

for (const warm of [true, false]) test(`adventure helper protects real SQL before normalizing layer, warm=${warm}`, t => {
  const f = fixture(t); f.corrupt('adv', '{broken'); if (!warm) f.cold();
  const before = f.sql(), cache = structuredClone(f.p.peek('adv')), dirty = f.p.dirtyCount;
  assert.throws(() => getAdvSave(f.p)); assert.deepEqual(f.sql(), before);
  assert.deepEqual(f.p.peek('adv'), cache); assert.equal(f.p.dirtyCount, dirty);
});
test('adventure login cannot roll over a damaged layer source before achievements', t => {
  const f = fixture(t); f.corrupt('adv', '{broken'); f.cold(); const before = f.sql();
  assert.throws(() => new AdventureModule().onEnter({ session: f.session, world: f.world } as any));
  assert.doesNotThrow(() => f.module.onEnter({ session: f.session, world: f.world } as any));
  assert.deepEqual(f.sql(), before); assert.equal(f.p.peek('adv'), undefined);
});
test('adventure helper uses the owning repository for independent players', t => {
  const f = fixture(t), repo = new Repo(f.db), p = new Player(repo, repo.getRole(f.p.rid)!);
  f.corrupt('adv', '{broken'); assert.throws(() => getAdvSave(p));
  p.set('adv', originalAdv()); assert.equal(p.flush(true), false);
  f.corrupt('adv', JSON.stringify(originalAdv())); assert.ok(p.flush(true));
});
test('originating adventure mutation rolls back assets on corrupted source history', t => {
  const f = fixture(t); f.corrupt('adv', '{broken'); const before = f.sql(), wallet = structuredClone(f.p.read('wallet'));
  assert.throws(() => f.p.commitMutation(() => { f.p.set('wallet', { res: { '-3': 7 } }); getAdvSave(f.p).layer++; }));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('wallet'), wallet); assert.deepEqual(f.packets, []);
});
test('old adventure missing layer fields retain metadata and the existing level-one default', t => {
  const f = fixture(t); f.corrupt('adv', JSON.stringify({ metadata: { keep: 'legacy' } }));
  f.repo.saveModule(f.p.rid, 'achieve', { entries: {}, snapshot_version: 3 }); f.cold();
  assert.equal(f.call(12501).achieve_list.find((r: any) => r.id === 3601).status, 0);
  const save = getAdvSave(f.p); assert.equal(save.layer, 1); assert.equal(save.bestLayer, 1);
  assert.deepEqual(f.p.read<any>('adv').metadata, { keep: 'legacy' });
});