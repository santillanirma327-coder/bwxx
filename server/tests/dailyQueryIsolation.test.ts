import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { DailyTaskModule } from '../src/game/modules/dailyTask.ts';
import { bootstrapSystemSync, flushSystemPushNow } from '../src/game/services/systemSync.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config'), schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
const NOW = Date.parse('2026-11-03T12:00:00+08:00') / 1000;
type Mode = 'missing' | 'legacy' | 'old' | 'ready' | 'claimed' | 'pending' | 'future';
const claimed = () => ({ day: '2026-11-03', tasks: Object.fromEntries(data.records<any>('daily_task_data', 'daily_task')
  .map(r => [r.task_id, { progress: r.value, status: 2 }])), boxes: [0, 1, 2, 3], metadata: { keep: 'original' } });
const ready = () => ({ day: '2026-11-03', tasks: { 10: { progress: 3, status: 0 } }, boxes: [], metadata: { keep: 'ready' } });
function fixture(t: TestContext, mode: Mode) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'daily-query', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '日常查询', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 })), now = NOW;
  if (mode === 'legacy') p.set('dailyTask', { day: '2026-11-03', metadata: { keep: 'legacy' } });
  if (mode === 'old') p.set('dailyTask', { ...claimed(), day: '2026-11-02' });
  if (mode === 'ready') p.set('dailyTask', ready());
  if (mode === 'claimed' || mode === 'pending') p.set('dailyTask', claimed());
  if (mode === 'future') p.set('dailyTask', { ...claimed(), day: '2026-11-04' });
  p.set('wallet', { res: {} }); p.set('bag', { items: [], next_id: 1 }); assert.equal(p.flush(true), true);
  if (mode === 'pending') p.set('dailyTask', ready());
  p.set('unrelated', { pending: 7 });
  const packets: any[] = [], handlers = new Map<number, any>();
  const session: any = { player: p, send(cmd: number, payload: any) { encodeFrame(cmd, schemas[cmd], payload, { fillDefaults: false }); packets.push({ cmd, payload: structuredClone(payload) }); } };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now, getOnline: () => session, log: { info() {}, error() {}, warn() {} } };
  session.world = world;
  const daily = new DailyTaskModule(); daily.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const context = (cmd = 0, args = {}) => ({ cmd, data: args, world, session, reply() {} });
  const call = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)(context(cmd, args)); return packets.findLast(r => r.cmd === cmd)?.payload; };
  const snapshot = () => structuredClone({ row: p.row, sql: db.all('SELECT * FROM role_module ORDER BY module'), dirty: p.dirtyCount,
    cache: ['dailyTask', 'wallet', 'bag', 'unrelated'].map(key => [key, p.peek(key)]) });
  return { db, repo, daily, world, session, context, call, packets, snapshot, get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; for (const key of ['dailyTask', 'wallet', 'bag', 'unrelated']) p.read(key); },
    setNow(value: number) { now = value; } };
}

for (const mode of ['missing', 'legacy', 'old', 'ready', 'claimed', 'pending', 'future'] as const)
  for (const entry of ['request', 'direct-push', 'system-push']) {
    test(`daily ${entry} projects ${mode} without creating defaults, rewriting claims or saving unrelated pending`, t => {
      const f = fixture(t, mode), before = f.snapshot();
      for (let repeat = 0; repeat < 3; repeat++) {
        f.packets.length = 0;
        if (entry === 'request') f.call(30501);
        if (entry === 'direct-push') f.daily.pushInfo(f.context());
        if (entry === 'system-push') { bootstrapSystemSync(f.world); flushSystemPushNow(f.p, ['dailyTask']); }
        assert.deepEqual(f.snapshot(), before);
        assert.deepEqual(f.packets.map(r => r.cmd), [30501]);
        const panel = f.packets[0].payload;
        assert.equal(panel.task_list.length, 16); assert.equal(panel.active_list.length, 4); assert.equal(panel.max_active, 100);
        if (mode === 'ready' || mode === 'pending') { assert.equal(panel.task_list.find((r: any) => r.task_id === 10).status, 1); assert.equal(panel.active, 0); }
        else if (mode === 'claimed' || mode === 'future') { assert.equal(panel.active, 100); assert.ok(panel.active_list.every((r: any) => r.status === 2)); }
        else { assert.equal(panel.active, 0); assert.ok(panel.task_list.every((r: any) => r.status === 0 && r.progress === 0)); }
      }
    });
  }

for (const mode of ['missing', 'legacy', 'old', 'ready', 'claimed', 'pending'] as const)
  for (const [cmd, args] of [[30503, { task_id: 2 }], [30503, { task_id: 999 }], [30504, { index: 4 }], [30504, { index: 99 }]] as const) {
    test(`daily refusal ${cmd}/${JSON.stringify(args)} leaves ${mode} and unrelated pending exact`, t => {
      const f = fixture(t, mode), before = f.snapshot();
      assert.equal(f.call(cmd, args).res, 0); assert.deepEqual(f.snapshot(), before);
      assert.deepEqual(f.packets.map(r => r.cmd), [cmd]);
    });
  }

for (const cmd of [30503, 30504]) test(`cross-day daily ${cmd} refusal never resets yesterday's task or box ledger`, t => {
  const f = fixture(t, 'old'), before = f.snapshot();
  assert.equal(f.call(cmd, cmd === 30503 ? { task_id: 10 } : { index: 1 }).res, 0);
  assert.deepEqual(f.snapshot(), before); assert.equal(f.p.flush(true), true);
  assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'dailyTask', undefined).day, '2026-11-02');
});

test('read-only daily panel works while every SQL write is rejected', t => {
  const f = fixture(t, 'ready'), before = f.snapshot(); f.repo.saveModule = () => { throw Error('read-only storage'); };
  assert.equal(f.call(30501).task_list.find((r: any) => r.task_id === 10).status, 1); assert.deepEqual(f.snapshot(), before);
});

for (const mode of ['ready', 'pending'] as const) for (const write of [1, 2, 3]) {
  test(`projected ${mode} reward rolls back partial SQL write ${write}, then saves one complete original award`, t => {
    const f = fixture(t, mode), beforeQuery = f.snapshot(); f.call(30501); assert.deepEqual(f.snapshot(), beforeQuery);
    const save = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (...args) => { save(...args); if (++writes === write) throw Error('partial daily reward SQL'); };
    const before = f.snapshot(); assert.equal(f.call(30503, { task_id: 10 }).res, 0); assert.equal(writes, write);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets.map(r => r.cmd), [30503]);
    f.repo.saveModule = save; assert.equal(f.call(30503, { task_id: 10 }).res, 1);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-2'], 40000);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'dailyTask', undefined).tasks['10'].status, 2);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
    f.cold(); const after = f.snapshot(); assert.equal(f.call(30503, { task_id: 10 }).res, 0); assert.deepEqual(f.snapshot(), after);
  });
}

test('queries project UTC+8 rollover, while real progress persists it and original rewards remain claimable once', t => {
  const f = fixture(t, 'old'), before = f.snapshot();
  assert.equal(f.call(30501).active, 0); assert.deepEqual(f.snapshot(), before);
  f.p.commitMutation(() => f.daily.progress(f.p, 10, 3));
  const saved = f.repo.loadModule<any>(f.p.rid, 'dailyTask', undefined);
  assert.equal(saved.day, '2026-11-03'); assert.deepEqual(saved.boxes, []); assert.equal(saved.tasks['10'].status, 1);
  assert.deepEqual(saved.metadata, { keep: 'original' });
  assert.equal(f.call(30503, { task_id: 10 }).res, 1); assert.equal(f.call(30503, { task_id: 10 }).res, 0);
});

test('login still resets daily evidence and completes login task durably without resetting on clock rollback', t => {
  const f = fixture(t, 'old'); f.daily.onEnter(f.context()); assert.equal(f.p.flush(true), true);
  const save = f.repo.loadModule<any>(f.p.rid, 'dailyTask', undefined);
  assert.equal(save.day, '2026-11-03'); assert.equal(save.tasks['1'].status, 1); assert.deepEqual(save.boxes, []);
  f.setNow(NOW - 86400); const before = f.snapshot(); f.call(30501); assert.deepEqual(f.snapshot(), before);
});

test('failed reward saves roll back legacy default fields as well as resources, before an exact retry', t => {
  const f = fixture(t, 'ready'), raw: any = ready(); delete raw.boxes;
  f.p.set('dailyTask', raw); assert.equal(f.p.flush(true), true); f.p.set('unrelated', { pending: 8 });
  const before = f.snapshot(), save = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { save(...args); throw Error('legacy default save failed'); };
  assert.equal(f.call(30503, { task_id: 10 }).res, 0); assert.deepEqual(f.snapshot(), before);
  assert.ok(!Object.hasOwn(f.p.peek<any>('dailyTask'), 'boxes'));
  f.repo.saveModule = save; assert.equal(f.call(30503, { task_id: 10 }).res, 1);
  assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'dailyTask', undefined).boxes, []);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-2'], 40000);
});
