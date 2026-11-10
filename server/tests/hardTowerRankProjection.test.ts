import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RankModule} from '../src/game/modules/rank.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {getRgmanSave} from '../src/game/modules/rgman.ts';
import {getDungeonSave} from '../src/game/services/dungeonState.ts';
import {assertHardTowerQuotaState, hardTowerQuotaLimits} from '../src/game/services/hardTowerQuotaStateValidation.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config'), limits = hardTowerQuotaLimits(data);
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never);
  world.now = () => Date.parse('2026-11-10T12:00:00+08:00') / 1000;
  t.after(() => {world.stop(); db.close();});
  const players = [12, 30, 0, 80].map((best, i) => {
    const zoneId = i === 3 ? 2 : 1, account = repo.findOrCreateAccount({account: 'hard-projection-' + i, zoneId});
    const p = world.createPlayer(repo.createRole({accountId: account.id, zoneId, name: '困难榜' + i, lev: 220, career: 1, sex: 1, realm: 1, gold: 0}));
    p.set('hero', {heroes: [createHero(105010, 10, 40, 10)], next_id: 11, max_num: 100, buy_count: 0}); p.set('formation', {pos: {1: 10}});
    getDungeonSave(p, world.now()); getRgmanSave(p, world.now()).hard_pass = best; p.markDirty('rgman'); assert.ok(p.flush(true)); return p;
  });
  const [own, target, zero, foreign] = players; assertHardTowerQuotaState(own, limits);
  const handlers = new Map<number, Function>(), packets: {cmd: number; data: any}[] = [];
  const session: any = {player: own, world, send: (cmd: number, value: unknown) => packets.push({cmd, data: structuredClone(value)})};
  world.onlineByRid.set(own.rid, session); world.onlineByRid.set(target.rid, {player: target} as never);
  new RankModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const call = (page = 1, num = 20) => {packets.length = 0; handlers.get(15001)!({cmd: 15001, data: {type: 25, page, num}, session, world}); return packets.at(-1)!.data;};
  const queue = () => handlers.get(15001)!({cmd: 15001, data: {type: 25, page: 1, num: 20}, session, world, deferReadQueries: true});
  const worship = () => {packets.length = 0; handlers.get(15006)!({cmd: 15006, data: {type: 25}, session, world}); return packets.find(p => p.cmd === 15006)!.data;};
  const state = () => structuredClone({roles: db.all('SELECT * FROM role ORDER BY rid'), modules: db.all('SELECT * FROM role_module ORDER BY rid,module'),
    globals: db.all('SELECT * FROM global_kv ORDER BY k'), players: players.map(p => ({dirty: p.dirtyCount, hard: p.peek('rgman'), hero: p.peek('hero')}))});
  return {db, repo, world, players, own, target, zero, foreign, call, queue, worship, session, packets, state};
}

test('healthy hard-tower requester keeps a legitimate thirty-floor leader with unrelated damaged heroes', t => {
  const f = fixture(t); f.target.set('hero', {heroes: 'damaged'});
  assert.equal(getRgmanSave(previewPlayer(f.target)).hard_pass, 30); const before = f.state(), reply = f.call();
  assert.equal(reply.total, 2); assert.equal(reply.list[0].id, f.target.rid); assert.equal(reply.list[0].val1, 30);
  assert.equal(reply.self_rank, 2); assert.equal(reply.self_val1, 12); assert.equal(reply.desc, ''); assert.deepEqual(f.state(), before);
});

test('hard-tower rank reads no unrelated heroes formation dungeon campaign arena or flame module', t => {
  const f = fixture(t), read = f.target.read.bind(f.target), batch = f.target.readMany.bind(f.target);
  const forbidden = ['hero', 'formation', 'dungeon', 'hangup', 'arena', 'yanshan', 'dgn', 'tactics', 'artifact'];
  f.target.read = ((key: string) => {assert.ok(!forbidden.includes(key), key); return read(key);}) as Player['read'];
  f.target.readMany = keys => {assert.ok(!keys.some(key => forbidden.includes(key))); return batch(keys);};
  const before = f.state(), reply = f.call(); assert.equal(reply.total, 2); assert.equal(reply.list[0].val1, 30); assert.deepEqual(f.state(), before);
});

test('hard-tower rank preserves local positive scores own off-page identity and its non-worship contract', t => {
  const f = fixture(t); f.own.set('rankWorship', null); const before = f.state(), reply = f.call(2, 1);
  assert.equal(reply.total, 2); assert.equal(reply.list[0].id, f.own.rid); assert.equal(reply.list[0].rank, 2);
  assert.equal(reply.self_rank, 2); assert.equal(reply.self_val1, 12); assert.equal(reply.is_worship, 1); assert.equal(reply.desc, '');
  const empty = f.call(99, 1); assert.deepEqual(empty.list, []); assert.equal(empty.self_rank, 2); assert.equal(empty.self_val1, 12);
  assert.equal(f.worship().res, 0); assert.deepEqual(f.state(), before);
});

for (const bad of [{hard_pass: 1201}, {buy_used: 1}, {draws: [40]}, {day: '2026-02-30'}]) test(`hard-tower rank retains its existing necessary source rejection ${JSON.stringify(bad)}`, t => {
  const f = fixture(t), original = structuredClone(f.target.read<any>('rgman')); f.target.set('rgman', {...original, ...bad});
  assert.throws(() => getRgmanSave(previewPlayer(f.target))); const before = f.state();
  assert.equal(f.call().total, 1); assert.deepEqual(f.state(), before);
  f.target.set('rgman', original); assert.equal(f.call().total, 2);
});

test('hard-tower rank rejects a pending permanent-progress rollback and recovers the repaired live source', t => {
  const f = fixture(t), original = structuredClone(f.target.read<any>('rgman')); f.target.set('rgman', {...original, hard_pass: 29});
  assert.throws(() => getRgmanSave(previewPlayer(f.target))); const before = f.state(); assert.equal(f.call().total, 1); assert.deepEqual(f.state(), before);
  f.target.set('rgman', original); assert.equal(f.call().list[0].val1, 30);
});

test('hard-tower rank cannot bypass durable claimed-milestone evidence', t => {
  const f = fixture(t), original = structuredClone(f.target.read<any>('rgman')); original.draws = [10]; f.target.set('rgman', original); assert.ok(f.target.flush(true));
  f.target.set('rgman', {...original, draws: []}); assert.throws(() => getRgmanSave(previewPlayer(f.target)));
  const before = f.state(); assert.equal(f.call().total, 1); assert.deepEqual(f.state(), before); f.target.set('rgman', original); assert.equal(f.call().total, 2);
});

test('hard-tower rank rejects malformed real SQL behind an already warm player cache', t => {
  const f = fixture(t); assert.equal(f.call().total, 2); const original = structuredClone(f.target.read<any>('rgman'));
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='rgman'", JSON.stringify({...original, hard_pass: -1}), f.target.rid);
  const before = f.state(); assert.equal(f.call().total, 1); assert.deepEqual(f.state(), before);
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='rgman'", JSON.stringify(original), f.target.rid);
  assert.equal(f.call().total, 2);
});

test('legacy hard-tower quota dates stay unchanged in offline pure ranking', t => {
  const f = fixture(t), legacy = {hard_pass: 30, day: '2000-1-2', free_used: 1, buy: 1, buy_used: 0, draws: [], emb: {}};
  f.world.onlineByRid.delete(f.target.rid); f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='rgman'", JSON.stringify(legacy), f.target.rid);
  f.world.invalidateRank(); const before = f.state(); assert.equal(f.call().list[0].val1, 30); assert.deepEqual(f.state(), before);
  assert.deepEqual(f.repo.loadModule(f.target.rid, 'rgman', undefined), legacy);
});

test('hard-tower online and retained failed-save progress stays current through successful SQL release', t => {
  const f = fixture(t); assert.equal(f.call().list[0].val1, 30); f.target.read<any>('rgman').hard_pass = 40;
  const direct = f.state(); assert.equal(f.call().list[0].val1, 40); assert.deepEqual(f.state(), direct);
  f.target.markDirty('rgman'); f.world.onlineByRid.delete(f.target.rid); f.world.retainUnsavedPlayer(f.target);
  const save = f.repo.saveModule.bind(f.repo); let unavailable = true;
  f.repo.saveModule = (rid, module, value) => {save(rid, module, value); if (unavailable && rid === f.target.rid && module === 'rgman') throw Error('hard progress write-after failure');};
  (f.world as any).tick(); assert.equal(f.repo.loadModule<any>(f.target.rid, 'rgman', undefined).hard_pass, 30);
  const pending = f.state(); assert.equal(f.call().list[0].val1, 40); assert.deepEqual(f.state(), pending);
  unavailable = false; (f.world as any).tick(); const persisted = f.state(); assert.equal(f.repo.loadModule<any>(f.target.rid, 'rgman', undefined).hard_pass, 40);
  assert.equal(f.call().list[0].val1, 40); assert.deepEqual(f.state(), persisted);
});

test('offline hard-tower snapshots keep the original thirty-second SQL refresh window', t => {
  const f = fixture(t); f.world.onlineByRid.delete(f.target.rid); t.mock.method(Date, 'now', () => 1800000000000);
  assert.equal(f.call().list[0].val1, 30); const save = f.repo.loadModule<any>(f.target.rid, 'rgman', undefined); save.hard_pass = 40; f.repo.saveModule(f.target.rid, 'rgman', save);
  assert.equal(f.call().list[0].val1, 30); t.mock.method(Date, 'now', () => 1800000030000); assert.equal(f.call().list[0].val1, 40);
});

test('network hard-tower readers share one projection and a later batch sees new unsaved progress', async t => {
  const f = fixture(t), original = f.world.rankEntries.bind(f.world), scopes: unknown[] = [];
  f.world.rankEntries = ((...args: unknown[]) => {scopes.push(args[0]); return Reflect.apply(original, f.world, args);}) as World['rankEntries'];
  const work = [f.queue(), f.queue()]; assert.equal(f.packets.length, 0); f.target.read<any>('rgman').hard_pass = 40;
  const before = f.state(); await Promise.all(work); assert.deepEqual(scopes, ['hardTower']); assert.equal(f.packets.length, 2);
  assert.equal(f.packets[0].data.list[0].val1, 40); assert.deepEqual(f.packets[0].data, f.packets[1].data); assert.deepEqual(f.state(), before);
  f.target.read<any>('rgman').hard_pass = 50; await f.queue(); assert.equal(f.packets.at(-1)!.data.list[0].val1, 50); assert.deepEqual(scopes, ['hardTower', 'hardTower']);
});
