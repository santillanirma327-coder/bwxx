import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RankModule} from '../src/game/modules/rank.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {getDungeonSave} from '../src/game/services/dungeonState.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';

const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never);
  world.now = () => Date.parse('2026-11-10T12:00:00+08:00') / 1000;
  t.after(() => {world.stop(); db.close();});
  const players = [12, 30, 0, 80].map((best, i) => {
    const zoneId = i === 3 ? 2 : 1, account = repo.findOrCreateAccount({account: 'trial-projection-' + i, zoneId});
    const p = world.createPlayer(repo.createRole({accountId: account.id, zoneId, name: '守卫榜' + i, lev: 220, career: 1, sex: 1, realm: 1, gold: 0}));
    p.set('hero', {heroes: [createHero(105010, 10, 40, 10)], next_id: 11, max_num: 100, buy_count: 0});
    p.set('formation', {pos: {1: 10}}); getDungeonSave(p, world.now()).trial.best = best; p.markDirty('dungeon'); assert.ok(p.flush(true)); return p;
  });
  const [own, target, zero, foreign] = players, handlers = new Map<number, Function>(), packets: {cmd: number; data: any}[] = [];
  const session: any = {player: own, world, send: (cmd: number, value: unknown) => packets.push({cmd, data: structuredClone(value)})};
  world.onlineByRid.set(own.rid, session); world.onlineByRid.set(target.rid, {player: target} as never);
  new RankModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const call = (page = 1, num = 20) => {packets.length = 0; handlers.get(15001)!({cmd: 15001, data: {type: 5, page, num}, session, world}); return packets.at(-1)!.data;};
  const queue = () => handlers.get(15001)!({cmd: 15001, data: {type: 5, page: 1, num: 20}, session, world, deferReadQueries: true});
  const worship = () => {packets.length = 0; handlers.get(15006)!({cmd: 15006, data: {type: 5}, session, world}); return packets.find(p => p.cmd === 15006)!.data;};
  const state = () => structuredClone({roles: db.all('SELECT * FROM role ORDER BY rid'), modules: db.all('SELECT * FROM role_module ORDER BY rid,module'),
    globals: db.all('SELECT * FROM global_kv ORDER BY k'), players: players.map(p => ({dirty: p.dirtyCount, dungeon: p.peek('dungeon')}))});
  return {db, repo, world, players, own, target, zero, foreign, call, queue, worship, session, packets, state};
}

test('healthy trial requester keeps the legitimate thirty-wave leader when unrelated pending heroes are damaged', t => {
  const f = fixture(t); f.target.set('hero', {heroes: 'damaged'});
  assert.equal(getDungeonSave(previewPlayer(f.target)).trial.best, 30); const before = f.state(), reply = f.call();
  assert.equal(reply.total, 2); assert.equal(reply.list[0].id, f.target.rid); assert.equal(reply.list[0].val1, 30);
  assert.equal(reply.self_rank, 2); assert.equal(reply.self_val1, 12); assert.equal(reply.desc, ''); assert.deepEqual(f.state(), before);
});

test('trial rank never reads unrelated cultivation campaign arena hard-tower or flame modules', t => {
  const f = fixture(t), read = f.target.read.bind(f.target), batch = f.target.readMany.bind(f.target);
  const forbidden = ['hero', 'formation', 'hangup', 'arena', 'rgman', 'yanshan', 'dgn', 'tactics', 'artifact'];
  f.target.read = ((key: string) => {assert.ok(!forbidden.includes(key), key); return read(key);}) as Player['read'];
  f.target.readMany = keys => {assert.ok(!keys.some(key => forbidden.includes(key))); return batch(keys);};
  const before = f.state(), reply = f.call(); assert.equal(reply.total, 2); assert.equal(reply.list[0].val1, 30); assert.deepEqual(f.state(), before);
});

test('trial rank retains same-zone positive progress ordering and own score beyond the requested page', t => {
  const f = fixture(t), before = f.state(), reply = f.call(2, 1);
  assert.equal(reply.total, 2); assert.equal(reply.list[0].id, f.own.rid); assert.equal(reply.list[0].rank, 2);
  assert.equal(reply.self_rank, 2); assert.equal(reply.self_val1, 12); assert.equal(reply.desc, '');
  const empty = f.call(99, 1); assert.deepEqual(empty.list, []); assert.equal(empty.self_val1, 12); assert.equal(empty.self_rank, 2); assert.deepEqual(f.state(), before);
});

test('legacy trial migration remains detached and does not advance the old daily period', t => {
  const f = fixture(t); f.target.set('dungeon', {his: {1010030: {count: 1}}, endlessAward: [40], day: '2000-1-2', todayPass: {1010030: 1}, buyCount: {1: 2}, firstAward: []});
  const before = f.state(), reply = f.call(); assert.equal(reply.list[0].val1, 40); assert.deepEqual(f.state(), before);
  assert.equal((f.target.peek<any>('dungeon')).trial, undefined); assert.equal((f.target.peek<any>('dungeon')).day, '2000-1-2');
});

for (const durable of [false, true]) test(`trial rank rejects necessary malformed ${durable ? 'offline SQL' : 'pending'} dungeon progress and recovers a repaired source`, t => {
  const f = fixture(t); assert.equal(f.call().total, 2); const original = structuredClone(f.target.read<any>('dungeon'));
  if (durable) {
    f.world.onlineByRid.delete(f.target.rid); f.world.invalidateRank();
    f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='dungeon'", JSON.stringify({...original, trial: {best: -1}}), f.target.rid);
  }
  else f.target.set('dungeon', {...original, trial: {best: -1}});
  const before = f.state(); assert.equal(f.call().total, 1); assert.deepEqual(f.state(), before);
  if (durable) {
    f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='dungeon'", JSON.stringify(original), f.target.rid); f.world.invalidateRank();
  } else f.target.set('dungeon', original);
  const repaired = f.state(); assert.equal(f.call().total, 2); assert.deepEqual(f.state(), repaired);
});

test('trial progress observes direct online changes and retained failed saves through successful SQL release', t => {
  const f = fixture(t); assert.equal(f.call().list[0].val1, 30); f.target.read<any>('dungeon').trial.best = 40;
  const direct = f.state(); assert.equal(f.call().list[0].val1, 40); assert.deepEqual(f.state(), direct);
  f.target.markDirty('dungeon'); f.world.onlineByRid.delete(f.target.rid); f.world.retainUnsavedPlayer(f.target);
  const save = f.repo.saveModule.bind(f.repo); let unavailable = true;
  f.repo.saveModule = (rid, module, value) => {if (unavailable && rid === f.target.rid && module === 'dungeon') throw Error('trial save unavailable'); save(rid, module, value);};
  (f.world as any).tick(); assert.equal(f.repo.loadModule<any>(f.target.rid, 'dungeon', undefined).trial.best, 30);
  const pending = f.state(); assert.equal(f.call().list[0].val1, 40); assert.deepEqual(f.state(), pending);
  unavailable = false; (f.world as any).tick(); const persisted = f.state();
  assert.equal(f.repo.loadModule<any>(f.target.rid, 'dungeon', undefined).trial.best, 40); assert.equal(f.call().list[0].val1, 40); assert.deepEqual(f.state(), persisted);
});

test('offline trial progress keeps the thirty-second snapshot and refreshes SQL on expiry', t => {
  const f = fixture(t); f.world.onlineByRid.delete(f.target.rid); t.mock.method(Date, 'now', () => 1800000000000);
  assert.equal(f.call().list[0].val1, 30); const save = f.repo.loadModule<any>(f.target.rid, 'dungeon', undefined); save.trial.best = 40;
  f.repo.saveModule(f.target.rid, 'dungeon', save); assert.equal(f.call().list[0].val1, 30);
  t.mock.method(Date, 'now', () => 1800000030000); assert.equal(f.call().list[0].val1, 40);
});

test('legitimate trial worship ignores unrelated leader heroes and preserves atomic rollback exact reward and duplicate rejection', t => {
  const f = fixture(t); f.own.read<any>('dungeon').trial.best = 0; f.own.markDirty('dungeon'); assert.ok(f.own.flush(true));
  f.target.set('hero', {heroes: 'damaged'}); f.own.set('pending-trial-proof', {n: 7});
  const save = f.repo.saveModule.bind(f.repo), before = f.state();
  f.repo.saveModule = (...args) => {save(...args); if (args[1] === 'wallet') throw Error('trial worship write-after failure');};
  assert.equal(f.worship().res, 0); assert.deepEqual(f.state(), before); assert.equal(f.own.peek('rankWorship'), undefined);
  f.repo.saveModule = save; assert.equal(f.worship().res, 1); assert.equal(f.call().is_worship, 1);
  assert.equal(f.repo.loadModule<any>(f.own.rid, 'wallet', undefined).res[RES_ATTR.prestige], 50);
  assert.deepEqual(f.repo.loadModule<any>(f.own.rid, 'rankWorship', undefined).types, [5]);
  const awarded = f.state(); assert.equal(f.worship().res, 0); assert.deepEqual(f.state(), awarded);
});

test('concurrent trial readers share one progress projection and later batches observe unsaved progress', async t => {
  const f = fixture(t), original = f.world.rankEntries.bind(f.world), scopes: unknown[] = [];
  f.world.rankEntries = ((...args: unknown[]) => {scopes.push(args[0]); return Reflect.apply(original, f.world, args);}) as World['rankEntries'];
  const work = [f.queue(), f.queue()]; assert.equal(f.packets.length, 0); f.target.read<any>('dungeon').trial.best = 40;
  const before = f.state(); await Promise.all(work); assert.deepEqual(scopes, ['trial']); assert.equal(f.packets.length, 2);
  assert.equal(f.packets[0].data.list[0].val1, 40); assert.deepEqual(f.packets[0].data, f.packets[1].data); assert.deepEqual(f.state(), before);
  f.target.read<any>('dungeon').trial.best = 50; await f.queue(); assert.equal(f.packets.at(-1)!.data.list[0].val1, 50); assert.deepEqual(scopes, ['trial', 'trial']);
});
