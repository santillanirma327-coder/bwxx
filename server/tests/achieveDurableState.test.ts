import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule, getAchieveSave } from '../src/game/modules/achieve.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config'), now = 1800000000;
const original = () => ({ snapshot_version: 3, entries: { 101: { progress: 180, status: 1 }, 1701: { progress: 5, status: 1 } }, metadata: { keep: 'achieve' } });
const malformed = ['{broken', 'null', '[]', '"invalid"', '{"entries":[]}', '{"entries":{"101":null}}',
  '{"entries":{"101":{"progress":-1,"status":1}}}', '{"entries":{"101":{"progress":1,"status":"2"}}}',
  '{"entries":{"101":{"progress":1,"status":3}}}', '{"entries":{"01":{"progress":1,"status":2}}}',
  '{"entries":{"101":{"progress":1.5,"status":1}}}', '{"snapshot_version":-1}', '{"snapshot_version":"3"}',
  '{"entries":{"101":{"status":2}}}'];
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'achieve-durable', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '成就存档', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  p.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }); p.set('formation', { pos: {} });
  p.set('achieve', original()); p.set('wallet', { res: {} }); p.set('bag', { items: [], next_id: 1 });
  const packets: any[] = [], handlers = new Map<number, any>(), module = new AchieveModule();
  const session: any = { player: p, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now, log: { info() {}, error() {}, warn() {} }, getOnline: () => session };
  session.world = world; module.register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); };
  call(12501); assert.ok(p.flush(true)); packets.length = 0;
  const corrupt = (raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'achieve');
  return { db, repo, world, session, module, packets, call, get p() { return p; },
    sql: () => db.all('SELECT * FROM role_module ORDER BY rid,module'), corrupt, repair: () => corrupt(JSON.stringify(original())),
    last: (cmd: number) => packets.findLast(r => r.cmd === cmd)?.payload,
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; }
  };
}

for (const raw of malformed) for (const source of ['warm-sql', 'cold-sql', 'pending']) {
  if (source === 'pending' && raw === '{broken') continue;
  for (const cmd of [12501, 12503]) test(`achievement ${cmd} preserves ${source} corruption ${raw}`, t => {
    const f = fixture(t);
    if (source === 'pending') f.p.set('achieve', JSON.parse(raw)); else { f.corrupt(raw); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 });
    const before = f.sql(), cache = structuredClone(f.p.peek('achieve')), dirty = f.p.dirtyCount;
    assert.doesNotThrow(() => f.call(cmd, { id: 101 }));
    if (cmd === 12501) { assert.equal(f.last(cmd).achieve_list.length, 397); assert.ok(f.last(cmd).achieve_list.every((r: any) => r.status === 0 && r.progress === 0)); }
    else assert.equal(f.last(cmd).res, 0);
    assert.ok(!f.packets.some(r => [17021, 12011, 12502].includes(r.cmd)));
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('achieve'), cache); assert.equal(f.p.dirtyCount, dirty);
    if (cache !== undefined) { f.p.markDirty('achieve'); assert.equal(f.p.flush(true), false); }
    else assert.throws(() => f.repo.saveModule(f.p.rid, 'achieve', original()));
    assert.deepEqual(f.sql(), before);
  });
}

for (const raw of malformed) test(`achievement login preserves malformed durable evidence ${raw}`, t => {
  const f = fixture(t); f.corrupt(raw); f.cold(); const before = f.sql();
  assert.doesNotThrow(() => f.module.onEnter({ session: f.session, world: f.world } as any));
  assert.equal(f.p.peek('achieve'), undefined); assert.equal(f.p.dirtyCount, 0); assert.deepEqual(f.sql(), before);
  assert.ok(f.last(12501).achieve_list.every((r: any) => r.status === 0));
});

for (const raw of [malformed[0], malformed[1], malformed[8]]) for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) {
  test(`achievement background ${mode} cannot overwrite ${raw} and repair retries exact pending`, t => {
    const f = fixture(t), pending = f.p.read<any>('achieve'); pending.entries['101'].progress = 179; pending.metadata.pending = 1;
    f.p.markDirty('achieve'); f.p.set('unrelated', { pending: 8 }); f.corrupt(raw);
    const before = f.sql(), expected = structuredClone(pending);
    if (mode === 'flush') assert.equal(f.p.flush(true), false);
    if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
    if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => { f.p.updateRole({ gold: 9 }); f.p.set('unrelated', { pending: 9 }); }));
    if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
    if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'achieve', expected));
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('achieve'), expected); assert.equal(f.p.row.gold, 0); assert.deepEqual(f.packets, []);
    f.repair(); assert.ok(f.p.flush(true)); assert.deepEqual(f.repo.loadModule(f.p.rid, 'achieve', undefined), expected);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 8 });
  });
}

test('achievement report protects its originating economy transaction from malformed SQL', t => {
  const f = fixture(t); f.corrupt('null'); const before = f.sql();
  assert.throws(() => f.p.commitMutation(() => { f.p.set('wallet', { res: { '-3': 8 } }); f.module.report(f.p, 1701, 8); }));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('wallet'), { res: {} }); assert.deepEqual(f.packets, []);
});

test('achievement repair allows both full original rewards once, preserving valid pending claims', t => {
  const f = fixture(t); f.corrupt('{broken'); f.call(12503, { id: 101 }); assert.equal(f.last(12503).res, 0);
  f.repair(); f.call(12503, { id: 101 }); assert.equal(f.last(12503).res, 1);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-3'], 500);
  const pending = f.p.read<any>('achieve'); pending.entries['1701'].status = 2; f.p.markDirty('achieve');
  const before = f.sql(); f.call(12503, { id: 1701 }); assert.equal(f.last(12503).res, 0); assert.deepEqual(f.sql(), before);
  assert.ok(f.p.flush(true)); f.cold(); const saved = f.sql();
  for (const id of [101, 1701]) { f.call(12503, { id }); assert.equal(f.last(12503).res, 0); }
  assert.deepEqual(f.sql(), saved); assert.deepEqual(f.p.read<any>('achieve').metadata, { keep: 'achieve' });
});

for (const value of [{ metadata: { keep: 'legacy' } }, { entries: { 101: { progress: 180, status: 2 } }, metadata: { keep: 'claimed' } }])
  test(`legacy achievement missing fields remain compatible: ${JSON.stringify(value)}`, t => {
    const f = fixture(t); f.corrupt(JSON.stringify(value)); f.cold(); f.call(12501); assert.ok(f.p.flush(true));
    assert.deepEqual(f.p.read<any>('achieve').metadata, value.metadata);
    if (value.entries) { f.call(12503, { id: 101 }); assert.equal(f.last(12503).res, 0); assert.equal(f.p.read<any>('achieve').entries['101'].status, 2); }
  });

test('detached achievement helper validates its own repository and installs the save guard', t => {
  const f = fixture(t); f.corrupt('{broken'); const repo = new Repo(f.db), p = new Player(repo, repo.getRole(f.p.rid)!);
  const before = f.sql(); assert.throws(() => getAchieveSave(p)); assert.equal(p.peek('achieve'), undefined);
  p.set('achieve', original()); assert.equal(p.flush(true), false); assert.deepEqual(f.sql(), before);
  f.repair(); assert.ok(p.flush(true)); assert.deepEqual(repo.loadModule(p.rid, 'achieve', undefined), original());
});

function liveFixture(t: TestContext) {
  let clock = now; t.mock.method(Date, 'now', () => clock * 1000);
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({ ...WORLD_DEPS(data), repo } as any); world.now = () => clock;
  t.after(() => { world.stop(); db.close(); });
  const a = repo.findOrCreateAccount({ account: 'achieve-live', zoneId: 1 });
  const make = (name: string) => new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const p = make('成就后台'), module = new AchieveModule(), packets: any[] = []; module.register({ on() {} });
  const session = new Session({ id: 'achieve-live', close() {} } as any, { sendFrame(_c: unknown, cmd: number, payload: any) { packets.push({ cmd, payload: structuredClone(payload) }); } } as any, world);
  session.player = p; session.account = a; session.state = 2; world.addSession(session); world.addOnline(session); world.modules = [module];
  p.set('achieve', original()); p.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }); p.set('formation', { pos: {} });
  module.onEnter({ session, world } as any); assert.ok(p.flush(true)); packets.length = 0;
  const pending = structuredClone(p.read<any>('achieve')); pending.metadata.pending = 1; p.set('achieve', pending); p.set('unrelated', { pending: 9 });
  const corrupt = (raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'achieve');
  return { db, repo, world, p, session, make, pending, packets, corrupt, repair: () => corrupt(JSON.stringify(original())),
    advance: () => { clock += 35; }, sql: () => db.all('SELECT * FROM role_module ORDER BY rid,module') };
}
test('real timer and owning disconnect preserve damaged achievement SQL and retry exact pending after repair', t => {
  const f = liveFixture(t); f.corrupt('{broken'); f.advance(); const before = f.sql(); (f.world as any).tick(); assert.deepEqual(f.sql(), before);
  f.session.cleanup(); assert.equal(f.session.player, null); assert.deepEqual(f.sql(), before); assert.equal(f.world.createPlayer(f.repo.getRole(f.p.rid)!), f.p);
  f.repair(); f.advance(); (f.world as any).tick(); assert.deepEqual(f.repo.loadModule(f.p.rid, 'achieve', undefined), f.pending);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 9 });
});
test('actual takeover and role switch cannot overwrite corrupted achievement claims', async t => {
  const f = liveFixture(t), other = f.make('其他角色'), handlers = new Map<number, any>();
  new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const candidate = new Session({ id: 'achieve-candidate', close() {} } as any, { sendFrame(_c: unknown, cmd: number, payload: any) { f.packets.push({ cmd, payload: structuredClone(payload) }); } } as any, f.world);
  candidate.account = f.session.account; candidate.state = 1; f.world.addSession(candidate);
  const call = (session: Session, rid: number) => handlers.get(10006)({ session, world: f.world, cmd: 10006, data: { rid }, reply: (cmd: number, payload: any) => session.send(cmd, payload) });
  f.corrupt('[]'); const before = f.sql(); await call(candidate, f.p.rid); assert.equal(candidate.player, null); assert.equal(f.world.getOnline(f.p.rid), f.session);
  await call(f.session, other.rid); assert.equal(f.session.player, f.p); assert.deepEqual(f.sql(), before);
  f.repair(); await call(candidate, f.p.rid); assert.equal(candidate.player?.rid, f.p.rid); assert.equal(f.session.player, null);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'achieve', undefined), f.pending);
});
