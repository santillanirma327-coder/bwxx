import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { DailyTaskModule, getDailyTaskSave } from '../src/game/modules/dailyTask.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const now = Date.parse('2026-11-03T12:00:00+08:00') / 1000;
const original = () => ({ day: '2026-11-03', tasks: Object.fromEntries(
  data.records<any>('daily_task_data', 'daily_task').map(r => [r.task_id, { progress: r.value, status: r.task_id === 10 ? 1 : 2 }])
), boxes: [], metadata: { keep: 'daily-durable' } });
const bad = ['{broken', 'null', '[]', '"invalid"', JSON.stringify({ tasks: [] }),
  JSON.stringify({ tasks: { 10: null } }), JSON.stringify({ tasks: { 10: { progress: -1, status: 1 } } }),
  JSON.stringify({ tasks: { 10: { progress: 3, status: '2' } } }),
  JSON.stringify({ boxes: [0, 0] }), JSON.stringify({ boxes: [4] }),
  JSON.stringify({ boxes: 'invalid' }), JSON.stringify({ day: '2026-02-30' })];
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'daily-durable', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '日常存档', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 });
  let p = new Player(repo, row), clock = now;
  const packets: any[] = [], handlers = new Map<number, any>();
  const session: any = { player: p, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => clock,
    log: { info() {}, error() {}, warn() {} }, getOnline: () => session };
  session.world = world;
  const daily = new DailyTaskModule(); daily.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); };
  p.set('dailyTask', original()); p.set('wallet', { res: {} }); p.set('bag', { items: [], next_id: 1 });
  assert.equal(p.flush(true), true); call(30501); assert.equal(p.flush(true), true); packets.length = 0;
  const sql = () => db.all('SELECT * FROM role_module ORDER BY rid,module');
  const corrupt = (raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, row.rid, 'dailyTask');
  return { db, repo, row, world, session, daily, call, packets, sql, corrupt,
    get p() { return p; }, last: (cmd: number) => packets.findLast(r => r.cmd === cmd)?.payload,
    cold() { p = new Player(repo, repo.getRole(row.rid)!); session.player = p; },
    setClock(value: number) { clock = value; },
    repair() { corrupt(JSON.stringify(original())); } };
}

for (const raw of bad) for (const source of ['warm-sql', 'cold-sql', 'pending']) {
  if (source === 'pending' && raw === '{broken') continue;
  for (const [cmd, args] of [[30501, {}], [30503, { task_id: 10 }], [30504, { index: 1 }]] as const) {
    test(`daily ${cmd} preserves ${source} corruption ${raw}`, t => {
      const f = fixture(t);
      if (source === 'pending') f.p.set('dailyTask', JSON.parse(raw));
      else { f.corrupt(raw); if (source === 'cold-sql') f.cold(); }
      f.p.set('unrelated', { pending: 7 });
      const before = f.sql(), cache = structuredClone(f.p.peek('dailyTask')), dirty = f.p.dirtyCount;
      assert.doesNotThrow(() => f.call(cmd, args));
      if (cmd === 30501) { assert.equal(f.last(cmd).active, 0); assert.ok(f.last(cmd).task_list.every((r: any) => r.status === 0)); }
      else assert.equal(f.last(cmd).res, 0);
      assert.ok(!f.packets.some(r => [17021, 12011, 30502].includes(r.cmd)));
      assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('dailyTask'), cache); assert.equal(f.p.dirtyCount, dirty);
      if (f.p.peek('dailyTask') !== undefined) {
        f.p.markDirty('dailyTask'); assert.equal(f.p.flush(true), false);
      } else assert.throws(() => f.repo.saveModule(f.p.rid, 'dailyTask', original()), 'cold refusal must install the save guard');
      assert.deepEqual(f.sql(), before);
    });
  }
}

for (const raw of [bad[0], bad[1], bad[8]]) for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) {
  test(`daily background ${mode} retains SQL corruption and exact pending retry ${raw}`, t => {
    const f = fixture(t), pending = f.p.read<any>('dailyTask'); pending.tasks['10'].progress = 2;
    f.p.markDirty('dailyTask'); f.p.set('unrelated', { pending: 7 }); f.corrupt(raw);
    const before = f.sql(), expected = structuredClone(pending);
    if (mode === 'flush') assert.equal(f.p.flush(true), false);
    if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
    if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => { f.p.updateRole({ gold: 91 }); f.p.set('unrelated', { pending: 8 }); }));
    if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
    if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'dailyTask', expected));
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('dailyTask'), expected);
    assert.equal(f.p.row.gold, 0); assert.equal(f.repo.getRole(f.p.rid)!.gold, 0); assert.deepEqual(f.packets, []);
    f.repair(); assert.equal(f.p.flush(true), true);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'dailyTask', undefined), expected);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
  });
}

test('daily login refuses corrupt SQL without creating or resetting claim evidence', t => {
  const f = fixture(t); f.corrupt('{broken'); f.cold(); const before = f.sql();
  assert.doesNotThrow(() => f.daily.onEnter({ cmd: 0, data: {}, session: f.session, world: f.world } as any));
  assert.equal(f.last(30501).active, 0); assert.equal(f.p.peek('dailyTask'), undefined);
  assert.equal(f.p.dirtyCount, 0); assert.deepEqual(f.sql(), before);
  assert.ok(!f.packets.some(r => r.cmd === 30502));
});

test('real gameplay progress cannot overwrite bad SQL or partially commit its originating reward', t => {
  const f = fixture(t); f.corrupt('null'); const before = f.sql();
  assert.throws(() => f.p.commitMutation(() => {
    f.p.set('wallet', { res: { '-2': 500 } }); f.daily.progress(f.p, 10, 1);
  }));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('wallet'), { res: {} }); assert.deepEqual(f.packets, []);
});

test('valid pending claims and metadata, rather than stale SQL, decide the reward', t => {
  const f = fixture(t), pending = f.p.read<any>('dailyTask'); pending.tasks['10'].status = 2; pending.boxes.push(0);
  f.p.markDirty('dailyTask'); const before = f.sql();
  f.call(30503, { task_id: 10 }); assert.equal(f.last(30503).res, 0);
  f.call(30504, { index: 1 }); assert.equal(f.last(30504).res, 0);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.flush(true), true);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'dailyTask', undefined), pending);
});

test('SQL repair permits complete original task and box rewards with durable duplicate refusal', t => {
  const f = fixture(t); f.corrupt('{broken'); f.call(30503, { task_id: 10 }); assert.equal(f.last(30503).res, 0);
  f.repair(); f.call(30503, { task_id: 10 }); assert.equal(f.last(30503).res, 1);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-2'], 40000);
  f.call(30504, { index: 1 }); assert.equal(f.last(30504).res, 1);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-2'], 50000);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-3'], 20);
  const after = f.sql(); f.cold(); f.call(30503, { task_id: 10 }); assert.equal(f.last(30503).res, 0);
  f.call(30504, { index: 1 }); assert.equal(f.last(30504).res, 0); assert.deepEqual(f.sql(), after);
  assert.deepEqual(f.p.read<any>('dailyTask').metadata, original().metadata);
});

test('old missing daily fields stay compatible and corrupt stale records are not reset at midnight', t => {
  const f = fixture(t); f.corrupt(JSON.stringify({ metadata: { keep: 'old' } })); f.cold(); f.call(30501);
  assert.equal(f.last(30501).task_list.length, 16); assert.equal(f.p.flush(true), true);
  assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'dailyTask', undefined).metadata, { keep: 'old' });
  f.corrupt(JSON.stringify({ day: '2026-11-02', tasks: { 10: { progress: 3, status: '2' } }, boxes: [] }));
  f.setClock(now + 86400); const before = f.sql(); f.call(30501); assert.deepEqual(f.sql(), before);
  f.p.markDirty('dailyTask'); assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before);
});

function liveFixture(t: TestContext) {
  let clock = now; t.mock.method(Date, 'now', () => clock * 1000);
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({ ...WORLD_DEPS(data), repo } as any);
  world.now = () => clock; t.after(() => { world.stop(); db.close(); });
  const a = repo.findOrCreateAccount({ account: 'daily-live', zoneId: 1 });
  const make = (name: string) => new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const p = make('日常后台'), daily = new DailyTaskModule(), packets: any[] = [];
  daily.register({ on() {} });
  const session = new Session({ id: 'daily-live', close() {} } as any,
    { sendFrame(_conn: unknown, cmd: number, payload: any) { packets.push({ cmd, payload: structuredClone(payload) }); } } as any, world);
  session.player = p; session.account = a; session.state = 2; world.addSession(session); world.addOnline(session); world.modules = [daily];
  p.set('dailyTask', original()); daily.onEnter({ session, world, cmd: 0, data: {}, reply() {} });
  assert.equal(p.flush(true), true); packets.length = 0;
  const sql = () => db.all('SELECT * FROM role_module ORDER BY rid,module');
  const corrupt = (raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'dailyTask');
  const pending = structuredClone(original()); pending.tasks['10'].progress = 2;
  p.set('dailyTask', pending); p.set('unrelated', { pending: 9 });
  return { db, repo, world, p, session, make, packets, sql, corrupt, pending,
    advance: () => { clock += 35; }, repair: () => corrupt(JSON.stringify(original())) };
}

test('real world timer preserves bad daily SQL and resumes exact pending progress after repair', t => {
  const f = liveFixture(t); f.corrupt('{broken'); f.advance(); const before = f.sql();
  assert.doesNotThrow(() => (f.world as any).tick()); assert.deepEqual(f.sql(), before);
  assert.deepEqual(f.p.read('dailyTask'), f.pending);
  f.repair(); f.advance(); (f.world as any).tick();
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'dailyTask', undefined), f.pending);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 9 });
});

test('owning disconnect retains daily progress until damaged SQL is repaired', t => {
  const f = liveFixture(t); f.corrupt('null'); const before = f.sql(); f.session.cleanup();
  assert.equal(f.session.player, null); assert.deepEqual(f.sql(), before);
  assert.equal(f.world.createPlayer(f.repo.getRole(f.p.rid)!), f.p); assert.deepEqual(f.p.read('dailyTask'), f.pending);
  f.repair(); assert.equal(f.p.flush(true), true);
  assert.deepEqual(new Player(f.repo, f.repo.getRole(f.p.rid)!).read('dailyTask'), f.pending);
});

test('actual takeover and role switch cannot overwrite damaged daily claims', async t => {
  const f = liveFixture(t), other = f.make('其他角色'), handlers = new Map<number, any>();
  new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const candidate = new Session({ id: 'daily-candidate', close() {} } as any,
    { sendFrame(_conn: unknown, cmd: number, payload: any) { f.packets.push({ cmd, payload: structuredClone(payload) }); } } as any, f.world);
  candidate.account = f.session.account; candidate.state = 1; f.world.addSession(candidate);
  const call = (session: Session, rid: number) => handlers.get(10006)({ session, world: f.world, cmd: 10006, data: { rid }, reply: (cmd: number, payload: any) => session.send(cmd, payload) });
  f.corrupt('[]'); const before = f.sql();
  await call(candidate, f.p.rid); assert.equal(candidate.player, null); assert.equal(f.world.getOnline(f.p.rid), f.session);
  await call(f.session, other.rid); assert.equal(f.session.player, f.p); assert.deepEqual(f.sql(), before);
  assert.ok(f.packets.filter(r => r.cmd === 10006).every(r => r.payload.code === 0));
  f.repair(); await call(candidate, f.p.rid); assert.equal(candidate.player?.rid, f.p.rid); assert.equal(f.session.player, null);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'dailyTask', undefined), f.pending);
});

test('partial SQL background failure retains daily and unrelated changes for one exact retry', t => {
  const f = liveFixture(t), before = f.sql(), save = f.repo.saveModule.bind(f.repo); let writes = 0;
  f.repo.saveModule = (...args) => { save(...args); if (++writes === 2) throw Error('partial daily SQL failure'); };
  assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('dailyTask'), f.pending);
  f.repo.saveModule = save; assert.equal(f.p.flush(true), true);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'dailyTask', undefined), f.pending);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 9 });
});

test('detached daily helper protects actual SQL even before any module login or query', t => {
  const f = fixture(t); f.corrupt('{broken');
  const repo = new Repo(f.db), p = new Player(repo, repo.getRole(f.p.rid)!); const before = f.sql();
  assert.throws(() => getDailyTaskSave(p)); assert.equal(p.peek('dailyTask'), undefined); assert.equal(p.dirtyCount, 0);
  p.set('dailyTask', original()); assert.equal(p.flush(true), false); assert.deepEqual(f.sql(), before);
  f.repair(); assert.equal(p.flush(true), true); assert.deepEqual(repo.loadModule(p.rid, 'dailyTask', undefined), original());
});

test('global daily progress validates the owning player repository rather than a previous world', t => {
  const previous = fixture(t), current = fixture(t);
  const pending = original(); pending.tasks['10'].progress = 2; current.p.set('dailyTask', pending);
  previous.corrupt('null');
  assert.doesNotThrow(() => previous.daily.progress(current.p, 10, 1));
  assert.equal(current.p.read<any>('dailyTask').tasks['10'].progress, 3); assert.equal(current.p.flush(true), true);
  assert.equal(current.repo.loadModule<any>(current.p.rid, 'dailyTask', undefined).tasks['10'].progress, 3);
  assert.equal(previous.repo.loadModule(previous.p.rid, 'dailyTask', undefined), null);
});

test('a sparse pending box list cannot grant rewards or serialize a new null claim into valid SQL', t => {
  const f = fixture(t), pending = { ...original(), boxes: new Array<number>(1) }; f.p.set('dailyTask', pending);
  const before = f.sql(); f.call(30504, { index: 1 }); assert.equal(f.last(30504).res, 0);
  assert.ok(!f.packets.some(r => [17021, 12011].includes(r.cmd))); assert.deepEqual(f.sql(), before);
  assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('dailyTask'), pending);
});
