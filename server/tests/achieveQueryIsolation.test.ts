import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule } from '../src/game/modules/achieve.ts';
import { bootstrapSystemSync, flushSystemPushNow } from '../src/game/services/systemSync.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { getRoleSave } from '../src/game/modules/role.ts';

const data = new GameData('data/config'), schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
type Mode = 'missing' | 'legacy' | 'old-version' | 'stale' | 'claimed' | 'pending';
function fixture(t: TestContext, mode: Mode) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'achieve-query', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '成就查询', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  p.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }); p.set('formation', { pos: {} });
  p.set('wallet', { res: {}, metadata: { keep: 'wallet' } }); p.set('bag', { items: [], next_id: 1000 });
  getRoleSave(p);
  if (mode === 'legacy') p.set('achieve', { metadata: { keep: mode } });
  if (mode === 'old-version') p.set('achieve', { entries: { 401: { progress: 100, status: 1 }, 402: { progress: 100, status: 2 } }, snapshot_version: 1, metadata: { keep: mode } });
  if (mode === 'stale' || mode === 'pending') p.set('achieve', { entries: { 101: { progress: 9, status: 0 } }, snapshot_version: 3, metadata: { keep: mode } });
  if (mode === 'claimed') p.set('achieve', { entries: { 101: { progress: 180, status: 2 } }, snapshot_version: 3, metadata: { keep: mode } });
  assert.ok(p.flush(true));
  if (mode === 'pending') p.set('achieve', { entries: { 101: { progress: 179, status: 0 } }, snapshot_version: 3, metadata: { keep: 'pending-only' } });
  p.set('unrelated', { pending: 7 });
  const packets: any[] = [], handlers = new Map<number, any>(), module = new AchieveModule();
  const session: any = { player: p, send(cmd: number, payload: any) { encodeFrame(cmd, schemas[cmd], payload, { fillDefaults: false }); packets.push({ cmd, payload: structuredClone(payload) }); } };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, getOnline: () => session, log: { info() {}, error() {}, warn() {} } };
  session.world = world; module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const context = (cmd = 0, args = {}) => ({ cmd, data: args, session, world, reply() {} });
  const call = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)(context(cmd, args)); return packets.findLast(r => r.cmd === cmd)?.payload; };
  const snapshot = () => structuredClone({ sql: db.all('SELECT * FROM role_module ORDER BY module'), roles: db.all('SELECT * FROM role'), row: p.row, dirty: p.dirtyCount, cache: (p as any).cache });
  return { db, repo, module, session, world, packets, call, context, snapshot, get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; for (const key of repo.listModules(p.rid)) p.read(key); }
  };
}

for (const mode of ['missing', 'legacy', 'old-version', 'stale', 'claimed', 'pending'] as const)
  for (const entry of ['request', 'direct-push', 'system-push']) test(`achievement ${entry} projects ${mode} without defaults, migration, source writes or pending saves`, t => {
    const f = fixture(t, mode), before = f.snapshot();
    for (let n = 0; n < 3; n++) {
      f.packets.length = 0;
      if (entry === 'request') f.call(12501);
      if (entry === 'direct-push') f.module.pushList(f.context());
      if (entry === 'system-push') { bootstrapSystemSync(f.world); flushSystemPushNow(f.p, ['achieve']); }
      assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets.map(r => r.cmd), [12501]);
      const panel = f.packets[0].payload.achieve_list; assert.equal(panel.length, 397);
      assert.equal(panel.find((r: any) => r.id === 101).status, mode === 'claimed' ? 2 : 1);
      if (mode === 'old-version') { assert.equal(panel.find((r: any) => r.id === 401).progress, 0); assert.equal(panel.find((r: any) => r.id === 402).status, 2); }
    }
  });

for (const mode of ['missing', 'legacy', 'old-version', 'stale', 'claimed'] as const) for (const id of [999999, 401])
  test(`achievement refusal ${id} leaves ${mode} and unrelated pending exact`, t => {
    const f = fixture(t, mode), before = f.snapshot(); assert.equal(f.call(12503, { id }).res, 0);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets.map(r => r.cmd), [12503]);
  });

test('achievement read projection works while every SQL write is rejected', t => {
  const f = fixture(t, 'stale'), before = f.snapshot(); f.repo.saveModule = () => { throw Error('Read-only SQL'); };
  assert.equal(f.call(12501).achieve_list.find((r: any) => r.id === 101).status, 1); assert.deepEqual(f.snapshot(), before);
});

for (const mode of ['missing', 'stale', 'pending'] as const) for (const write of [1, 2, 3])
  test(`achievement projected ${mode} claim rolls back SQL write ${write}, then persists full reward and all source repairs once`, t => {
    const f = fixture(t, mode), before = f.snapshot(); f.call(12501); assert.deepEqual(f.snapshot(), before);
    const save = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (...args) => { save(...args); if (++writes === write) throw Error('Partial achievement SQL'); };
    assert.equal(f.call(12503, { id: 101 }).res, 0); assert.equal(writes, write); assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(f.packets.map(r => r.cmd), [12503]); f.repo.saveModule = save;
    assert.equal(f.call(12503, { id: 101 }).res, 1); assert.equal(f.p.dirtyCount, 0);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-3'], 500);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'achieve', undefined).entries['101'].status, 2);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
    f.cold(); const after = f.snapshot(); assert.equal(f.call(12503, { id: 101 }).res, 0); assert.deepEqual(f.snapshot(), after);
  });

for (const mode of ['missing', 'legacy', 'old-version', 'stale'] as const) test(`achievement login still persists real ${mode} source refresh and version migration`, t => {
  const f = fixture(t, mode); f.module.onEnter(f.context()); assert.ok(f.p.dirtyCount > 1); assert.ok(f.p.flush(true));
  const saved = f.repo.loadModule<any>(f.p.rid, 'achieve', undefined);
  assert.equal(saved.entries['101'].progress, 180); assert.equal(saved.entries['101'].status, 1); assert.equal(saved.snapshot_version, 3);
});

test('achievement query follows pending real sources while leaving source and claim modules detached', t => {
  const f = fixture(t, 'stale'); f.p.set('gameplayAchievementProgress', { generalDraws: 5, travelOrange: 1, travelRed: 0, sacrificedHeroes: 0, guildDungeonChallenges: 0, guildDungeonKills: 0 });
  const before = f.snapshot(), panel = f.call(12501).achieve_list; assert.deepEqual(f.snapshot(), before);
  for (const id of [1701, 1801]) assert.equal(panel.find((r: any) => r.id === id).status, 1);
});
