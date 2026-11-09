import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule } from '../src/game/modules/achieve.ts';
import { getDungeonSave, refreshDungeonDayIfNeeded } from '../src/game/services/dungeonState.ts';
import { assertDungeonProgressSave } from '../src/game/services/dungeonProgressValidation.ts';
import { DungeonModule } from '../src/game/modules/dungeon.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { World } from '../src/game/world.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const originalDungeon = () => ({ his: { 1010100: { dungeon_id: 1010100, count: 1, first_time: 1, is_pass_award: 0 } }, todayPass: {}, day: '2026-11-04', buyCount: {}, firstAward: [], endlessAward: [], trial: { best: 100, start: 90, next: 90, status: 1, passed: [] }, metadata: { keep: 'dungeon' } });
const badDungeon = ['{broken', 'null', '[]', '{}', '{"his":null}', '{"his":[]}', '{"his":{"1010100":null}}', '{"his":{"1010100":{}}}', '{"his":{"1010100":{"count":-1}}}', '{"his":{"1010100":{"count":"1"}}}', '{"his":{"1010100":{"count":1.5}}}', '{"his":{"01010100":{"count":1}}}', '{"his":{},"trial":null}', '{"his":{},"trial":[]}', '{"his":{},"trial":{}}', '{"his":{},"trial":{"best":-1}}', '{"his":{},"trial":{"best":"100"}}', '{"his":{},"trial":{"best":1.5}}', '{"his":{},"endlessAward":null}', '{"his":{},"endlessAward":[-1]}', '{"his":{},"endlessAward":["100"]}'];
const cases = [{ key: 'dungeon', id: 3301, original: originalDungeon, bad: badDungeon }];

test('dungeon history validation checks own entries without materializing an entries array', () => {
  const his = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [String(1010001 + i), { count: 1 }]));
  const inherited = Object.create({ '1012001': { get count() { throw Error('inherited history must be ignored'); } } }); Object.assign(inherited, his);
  assert.doesNotThrow(() => assertDungeonProgressSave({ his: inherited }));
  inherited['1012000'] = { count: -1 };
  assert.throws(() => assertDungeonProgressSave({ his: inherited }), /副本进度来源存档异常/);
});
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'achieve-sources', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '成就来源', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  p.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }); p.set('formation', { pos: {} });
  p.set('wallet', { res: {} }); p.set('bag', { items: [], next_id: 1000 }); p.set('achieve', { entries: {}, snapshot_version: 3, metadata: { keep: 'claims' } });
  p.set('dungeon', originalDungeon());
  const packets: any[] = [], handlers = new Map<number, any>(), module = new AchieveModule();
  const session: any = { player: p, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, getOnline: () => session, invalidateRank() {}, log: { info() {}, error() {}, warn() {} } };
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

for (const id of [3301, 3401]) test(`bad cold dungeon cannot award old qualified achievement ${id} and exact repair grants once`, t => {
  const f = fixture(t); f.corrupt('dungeon', '{broken'); f.cold(); const before = f.sql();
  assert.equal(f.call(12503, { id }).res, 0); assert.deepEqual(f.sql(), before);
  f.corrupt('dungeon', JSON.stringify(originalDungeon()));
  assert.equal(f.call(12503, { id }).res, 1);
  assert.deepEqual(f.p.read<any>('wallet').res, { '-3': 200, '-2': 50000 });
  assert.deepEqual(f.p.read<any>('dungeon'), originalDungeon());
  f.cold(); assert.equal(f.call(12503, { id }).res, 0);
});
for (const warm of [true, false]) test(`dungeon helper validates actual source before migration and daily reset, warm=${warm}`, t => {
  const f = fixture(t); f.corrupt('dungeon', '{broken'); if (!warm) f.cold();
  const before = f.sql(), pending = structuredClone(f.p.peek('dungeon')), dirty = f.p.dirtyCount;
  assert.throws(() => getDungeonSave(f.p, f.world.now()));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('dungeon'), pending); assert.equal(f.p.dirtyCount, dirty);
});
test('command day refresh skips unchanged history and validates once when the Shanghai day advances', t => {
  const f = fixture(t), now = f.world.now();
  getDungeonSave(f.p, now);
  let validations = 0;
  const readValidated = f.p.readValidated.bind(f.p);
  f.p.readValidated = ((key: string, validate: (value: unknown) => void) => {
    if (key === 'dungeon') validations++;
    return readValidated(key, validate);
  }) as typeof f.p.readValidated;
  refreshDungeonDayIfNeeded(f.p, now);
  assert.equal(validations, 0);
  refreshDungeonDayIfNeeded(f.p, now + 86400);
  assert.equal(validations, 1);
  assert.equal(f.p.read<any>('dungeon').day, new Date((now + 86400 + 8 * 3600) * 1000).toISOString().slice(0, 10));
});

test('command day refresh resets quotas at Shanghai midnight and preserves permanent history', t => {
  const f = fixture(t), midnight = Date.parse('2026-11-11T00:00:00+08:00') / 1000;
  const save = getDungeonSave(f.p, midnight - 1);
  save.todayPass = { 1: 2 }; save.buyCount = { 1: 1 };
  save.endlessRun = { buffId: 1, buffUntil: 5, hp: { 1: 123 } };
  f.p.markDirty('dungeon'); assert.ok(f.p.flush(true));
  const permanent = structuredClone({ his: save.his, firstAward: save.firstAward, endlessAward: save.endlessAward });
  refreshDungeonDayIfNeeded(f.p, midnight - 1);
  assert.deepEqual(save.todayPass, { 1: 2 }); assert.deepEqual(save.buyCount, { 1: 1 });
  refreshDungeonDayIfNeeded(f.p, midnight);
  assert.equal(save.day, '2026-11-11'); assert.deepEqual(save.todayPass, {}); assert.deepEqual(save.buyCount, {});
  assert.equal(save.endlessRun, undefined);
  assert.deepEqual(save.trial, { best: 100, start: 90, next: 90, status: 1, passed: [] });
  assert.deepEqual({ his: save.his, firstAward: save.firstAward, endlessAward: save.endlessAward }, permanent);
  assert.ok(f.p.flush(true)); f.cold();
  assert.deepEqual(getDungeonSave(f.p, midnight).todayPass, {});
  assert.equal(f.p.read<any>('dungeon').day, '2026-11-11');
});

test('command day refresh cannot roll back a future day or replenish quotas after clock rollback', t => {
  const f = fixture(t), now = f.world.now();
  const save = getDungeonSave(f.p, now + 86400);
  save.todayPass = { 1: 2 }; save.buyCount = { 1: 1 }; f.p.markDirty('dungeon'); assert.ok(f.p.flush(true));
  const before = structuredClone(save), sql = f.sql();
  refreshDungeonDayIfNeeded(f.p, now);
  assert.deepEqual(save, before); assert.equal(f.p.dirtyCount, 0); assert.deepEqual(f.sql(), sql);
});

for (const source of ['sql', 'pending']) test(`command day fast path keeps actual dungeon reads and saves protected against bad ${source}`, t => {
  const f = fixture(t), now = f.world.now(); getDungeonSave(f.p, now); assert.ok(f.p.flush(true));
  if (source === 'sql') f.corrupt('dungeon', '{broken');
  else f.p.read<any>('dungeon').his['1010100'].count = -1;
  const sql = f.sql(), pending = structuredClone(f.p.peek('dungeon'));
  assert.doesNotThrow(() => refreshDungeonDayIfNeeded(f.p, now));
  assert.throws(() => getDungeonSave(f.p, now));
  assert.deepEqual(f.sql(), sql); assert.deepEqual(f.p.peek('dungeon'), pending);
  f.p.markDirty('dungeon'); assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), sql);
});

test('command midnight refresh preserves corrupt SQL and pending quotas until exact repair', t => {
  const f = fixture(t), now = Date.parse('2026-11-10T23:59:59+08:00') / 1000;
  const save = getDungeonSave(f.p, now); save.todayPass = { 1: 2 }; save.buyCount = { 1: 1 };
  f.p.markDirty('dungeon'); assert.ok(f.p.flush(true));
  const valid = JSON.stringify(save); f.corrupt('dungeon', '{broken');
  const pending = structuredClone(save), sql = f.sql(), dirty = f.p.dirtyCount;
  assert.throws(() => refreshDungeonDayIfNeeded(f.p, now + 1));
  assert.deepEqual(f.p.peek('dungeon'), pending); assert.deepEqual(f.sql(), sql); assert.equal(f.p.dirtyCount, dirty);
  f.corrupt('dungeon', valid); refreshDungeonDayIfNeeded(f.p, now + 1);
  assert.equal(save.day, '2026-11-11'); assert.deepEqual(save.todayPass, {}); assert.deepEqual(save.buyCount, {});
});

test('command day refresh validates cold sources and canonicalizes legacy days', t => {
  const f = fixture(t), now = Date.parse('2026-11-04T12:00:00+08:00') / 1000;
  f.corrupt('dungeon', '{broken'); f.cold(); const sql = f.sql();
  assert.throws(() => refreshDungeonDayIfNeeded(f.p, now));
  assert.deepEqual(f.sql(), sql); assert.equal(f.p.peek('dungeon'), undefined);
  const legacy = { ...originalDungeon(), day: '2026-11-4', todayPass: { 1: 2 }, buyCount: { 1: 1 } };
  f.corrupt('dungeon', JSON.stringify(legacy)); refreshDungeonDayIfNeeded(f.p, now);
  const save = f.p.read<any>('dungeon');
  assert.equal(save.day, '2026-11-04'); assert.deepEqual(save.todayPass, { 1: 2 }); assert.deepEqual(save.buyCount, { 1: 1 });
});

test('dungeon helper installs save protection on the owning repository even outside world', t => {
  const f = fixture(t), repo = new Repo(f.db), p = new Player(repo, repo.getRole(f.p.rid)!);
  f.corrupt('dungeon', '{broken'); assert.throws(() => getDungeonSave(p));
  p.set('dungeon', originalDungeon()); assert.equal(p.flush(true), false);
  f.corrupt('dungeon', JSON.stringify(originalDungeon())); assert.equal(p.flush(true), true);
});
test('originating dungeon mutation rolls back paid assets and pending state on invalid historical source', t => {
  const f = fixture(t); f.corrupt('dungeon', '{broken'); const before = f.sql(), wallet = structuredClone(f.p.read('wallet'));
  assert.throws(() => f.p.commitMutation(() => { f.p.set('wallet', { res: { '-3': 7 } }); getDungeonSave(f.p, f.world.now()).trial.best++; }));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('wallet'), wallet); assert.deepEqual(f.packets, []);
});
test('actual dungeon login cannot initialize over damaged source before achievement login', t => {
  const f = fixture(t); f.corrupt('dungeon', '{broken'); f.cold(); const before = f.sql();
  assert.throws(() => new DungeonModule().onEnter({ session: f.session, world: f.world } as any));
  assert.doesNotThrow(() => f.module.onEnter({ session: f.session, world: f.world } as any));
  assert.deepEqual(f.sql(), before); assert.equal(f.p.peek('dungeon'), undefined);
});
test('legacy dungeon migration preserves already displayed floors and unknown metadata', t => {
  const f = fixture(t), old: any = originalDungeon(); delete old.trial; delete old.endlessAward;
  f.corrupt('dungeon', JSON.stringify(old)); f.cold(); const before = f.sql();
  const panel = f.call(12501); assert.equal(panel.achieve_list.find((r: any) => r.id === 3401).status, 1); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(12503, { id: 3401 }).res, 1);
  assert.equal(f.p.read<any>('dungeon').trial.best, 100); assert.deepEqual(f.p.read<any>('dungeon').metadata, old.metadata);
  f.cold(); assert.equal(f.call(12503, { id: 3401 }).res, 0);
});
test('healthy independent trial and tower progress are not mixed by validation or read projections', t => {
  const f = fixture(t), source = originalDungeon(); source.trial.best = 0;
  f.repo.saveModule(f.p.rid, 'achieve', { entries: {}, snapshot_version: 3 });
  f.corrupt('dungeon', JSON.stringify(source)); f.cold();
  const panel = f.call(12501).achieve_list; assert.equal(panel.find((r: any) => r.id === 3301).progress, 100);
  assert.equal(panel.find((r: any) => r.id === 3401).progress, 0); assert.deepEqual(f.p.read('dungeon'), source);
});

test('scheduled real dungeon panel refresh refuses newly damaged history without an uncaught exception', t => {
  const f = fixture(t); t.mock.timers.enable({ apis: ['setTimeout'] });
  f.p.set('hero', { heroes: [createHero(105010, 1, 600, 12)], next_id: 2, max_num: 100, buy_count: 0 });
  f.p.set('formation', { pos: { 4: 1 } });
  const save = getDungeonSave(f.p, f.world.now()); save.his['1020001'] = { dungeon_id: 1020001, count: 1, first_time: 1, is_pass_award: 1 };
  f.p.markDirty('dungeon'); assert.ok(f.p.flush(true));
  const handlers = new Map<number, any>(); new DungeonModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  handlers.get(11005)({ cmd: 11005, data: { dungeon_id: 1020001 }, session: f.session, world: f.world });
  assert.equal(f.packets.findLast(p => p.cmd === 11005)?.payload.res, 1);
  f.corrupt('dungeon', '{broken'); const before = f.sql(), errors: string[] = [];
  f.world.log.error = (message: string) => errors.push(message);
  assert.doesNotThrow(() => t.mock.timers.tick(8001));
  assert.deepEqual(f.sql(), before); assert.ok(errors.some(message => message.includes('副本延迟面板刷新失败')));
});

test('world tick isolates a bad dungeon source and still saves another online player, then retries after repair', t => {
  const f = fixture(t); let stamp = 1800000000; t.mock.method(Date, 'now', () => stamp * 1000);
  const world = new World({ ...WORLD_DEPS(data), repo: f.repo } as any); world.now = () => stamp;
  t.after(() => { world.sessions.clear(); world.onlineByRid.clear(); world.stop(); });
  const account = f.repo.findOrCreateAccount({ account: 'healthy-tick', zoneId: 1 });
  const healthy = new Player(f.repo, f.repo.createRole({ accountId: account.id, zoneId: 1, name: '正常角色', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  getDungeonSave(healthy, stamp); assert.ok(healthy.flush(true)); healthy.set('unrelated', { n: 9 });
  const source = f.p.read<any>('dungeon'); source.metadata.pending = 8; f.p.markDirty('dungeon');
  const pending = structuredClone(source); f.corrupt('dungeon', '{broken');
  world.sessions.set('bad', { player: f.p } as any); world.sessions.set('healthy', { player: healthy } as any);
  stamp += 35; assert.doesNotThrow(() => (world as any).tick());
  assert.equal(f.db.get<any>('SELECT data FROM role_module WHERE rid=? AND module=?', f.p.rid, 'dungeon').data, '{broken');
  assert.deepEqual(f.repo.loadModule(healthy.rid, 'unrelated', undefined), { n: 9 });
  assert.deepEqual(f.p.read('dungeon'), pending);
  f.corrupt('dungeon', JSON.stringify(originalDungeon())); stamp += 35;
  assert.doesNotThrow(() => (world as any).tick());
  assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'dungeon', undefined).metadata, pending.metadata);
});
