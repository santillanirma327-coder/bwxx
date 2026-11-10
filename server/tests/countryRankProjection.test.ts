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

const data = new GameData('data/config'), types = [21, 22, 23, 24];
const ownScores = [12, 15, 8, 21], targetScores = [30, 42, 18, 55];
const history = (id: number) => ({dungeon_id: id, count: 1, first_time: 1, is_pass_award: 1});
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never);
  world.now = () => Date.parse('2026-11-10T12:00:00+08:00') / 1000;
  t.after(() => {world.stop(); db.close();});
  const players = [ownScores, targetScores, [0, 0, 0, 0], [80, 90, 100, 110]].map((scores, i) => {
    const zoneId = i === 3 ? 2 : 1, account = repo.findOrCreateAccount({account: 'country-projection-' + i, zoneId});
    const p = world.createPlayer(repo.createRole({accountId: account.id, zoneId, name: '四国榜' + i, lev: 220, career: 1, sex: 1, realm: 1, gold: 0}));
    p.set('hero', {heroes: [createHero(105010, 10, 40, 10)], next_id: 11, max_num: 100, buy_count: 0}); p.set('formation', {pos: {1: 10}});
    const save = getDungeonSave(p, world.now());
    for (const [j, type] of types.entries()) if (scores[j]) {const id = (type + 87) * 10000 + scores[j]; save.his[id] = history(id);}
    p.markDirty('dungeon'); assert.ok(p.flush(true)); return p;
  });
  const [own, target, zero, foreign] = players, handlers = new Map<number, Function>(), packets: {cmd: number; data: any}[] = [];
  const session: any = {player: own, world, send: (cmd: number, value: unknown) => packets.push({cmd, data: structuredClone(value)})};
  world.onlineByRid.set(own.rid, session); world.onlineByRid.set(target.rid, {player: target} as never);
  new RankModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const call = (type = 21, page = 1, num = 20) => {packets.length = 0; handlers.get(15001)!({cmd: 15001, data: {type, page, num}, session, world}); return packets.at(-1)!.data;};
  const queue = (type: number) => handlers.get(15001)!({cmd: 15001, data: {type, page: 1, num: 20}, session, world, deferReadQueries: true});
  const worship = (type: number) => {packets.length = 0; handlers.get(15006)!({cmd: 15006, data: {type}, session, world}); return packets.find(p => p.cmd === 15006)!.data;};
  const state = () => structuredClone({roles: db.all('SELECT * FROM role ORDER BY rid'), modules: db.all('SELECT * FROM role_module ORDER BY rid,module'),
    globals: db.all('SELECT * FROM global_kv ORDER BY k'), players: players.map(p => ({dirty: p.dirtyCount, dungeon: p.peek('dungeon'), hero: p.peek('hero')}))});
  return {db, repo, world, players, own, target, zero, foreign, call, queue, worship, packets, state};
}

for (const [i, type] of types.entries()) {
  test(`country ${type} keeps its distinct legitimate score when unrelated pending heroes are damaged`, t => {
    const f = fixture(t); f.target.set('hero', {heroes: 'damaged'});
    const id = (type + 87) * 10000 + targetScores[i]; assert.equal(getDungeonSave(previewPlayer(f.target)).his[id].count, 1);
    const before = f.state(), reply = f.call(type);
    assert.equal(reply.total, 2); assert.equal(reply.list[0].id, f.target.rid); assert.equal(reply.list[0].val1, targetScores[i]);
    assert.equal(reply.self_rank, 2); assert.equal(reply.self_val1, ownScores[i]); assert.deepEqual(f.state(), before);
  });
  test(`country ${type} reads no unrelated heroes formation campaign arena hard-tower or flame module`, t => {
    const f = fixture(t), read = f.target.read.bind(f.target), batch = f.target.readMany.bind(f.target);
    const forbidden = ['hero', 'formation', 'hangup', 'arena', 'rgman', 'yanshan', 'dgn', 'tactics', 'artifact'];
    f.target.read = ((key: string) => {assert.ok(!forbidden.includes(key), key); return read(key);}) as Player['read'];
    f.target.readMany = keys => {assert.ok(!keys.some(key => forbidden.includes(key))); return batch(keys);};
    const before = f.state(), reply = f.call(type); assert.equal(reply.total, 2); assert.equal(reply.list[0].val1, targetScores[i]); assert.deepEqual(f.state(), before);
  });
  test(`country ${type} preserves positive local distinct scores pagination own rank and empty desc`, t => {
    const f = fixture(t), before = f.state(), reply = f.call(type, 2, 1);
    assert.equal(reply.total, 2); assert.equal(reply.list[0].id, f.own.rid); assert.equal(reply.list[0].rank, 2);
    assert.equal(reply.list[0].val1, ownScores[i]); assert.equal(reply.list[0].desc, `${ownScores[i]}层`);
    assert.equal(reply.self_rank, 2); assert.equal(reply.self_val1, ownScores[i]); assert.equal(reply.desc, '');
    const empty = f.call(type, 99, 1); assert.deepEqual(empty.list, []); assert.equal(empty.self_rank, 2); assert.equal(empty.self_val1, ownScores[i]); assert.deepEqual(f.state(), before);
  });
  test(`country ${type} retains necessary pending dungeon rejection and repaired source recovery`, t => {
    const f = fixture(t), save = structuredClone(f.target.read<any>('dungeon')); f.target.set('dungeon', {...save, his: {'1080030': {count: -1}}});
    assert.throws(() => getDungeonSave(previewPlayer(f.target))); const before = f.state(); assert.equal(f.call(type).total, 1); assert.deepEqual(f.state(), before);
    f.target.set('dungeon', save); const repaired = f.state(); assert.equal(f.call(type).total, 2); assert.deepEqual(f.state(), repaired);
  });
  test(`country ${type} keeps its non-worship contract even with unrelated malformed worship pending`, t => {
    const f = fixture(t); f.own.set('rankWorship', null); const before = f.state();
    assert.equal(f.call(type).is_worship, 1); assert.equal(f.worship(type).res, 0); assert.deepEqual(f.state(), before);
  });
  test(`country ${type} limits scores to cleared layers 1..600 in its own range`, t => {
    const f = fixture(t), first = (type + 87) * 10000, save = getDungeonSave(f.target);
    save.his = {[first]: history(first), [first + 601]: history(first + 601), [first + 600]: {...history(first + 600), count: 0}, 1010600: history(1010600)};
    const before = f.state(); assert.equal(f.call(type).total, 1); assert.deepEqual(f.state(), before);
    save.his[first + 1] = {...history(first + 1), count: 8}; assert.equal(f.call(type).self_rank, 1); assert.equal(f.call(type).list[1].val1, 1);
    save.his[first + 600].count = 1; assert.equal(f.call(type).list[0].val1, 600);
  });
}

test('country rank preserves legacy sparse history and old daily period in a detached view', t => {
  const f = fixture(t); f.target.set('dungeon', {his: {1080030: {count: 1}}, endlessAward: [], day: '2000-1-2', todayPass: {}, buyCount: {}, firstAward: []});
  const before = f.state(); assert.equal(f.call(21).list[0].val1, 30); assert.equal(f.call(22).total, 1); assert.deepEqual(f.state(), before);
  assert.equal(f.target.peek<any>('dungeon').trial, undefined); assert.equal(f.target.peek<any>('dungeon').day, '2000-1-2');
});

test('fractional country-like enum values retain the original empty board without source projections', t => {
  const f = fixture(t), before = f.state();
  f.world.rankEntries = (() => {assert.fail('unsupported enum must not project any source');}) as World['rankEntries'];
  const reply = f.call(21.5); assert.equal(reply.total, 0); assert.deepEqual(reply.list, []); assert.equal(reply.self_rank, 0); assert.deepEqual(f.state(), before);
});

test('country rank rejects malformed offline SQL history without rewriting it and recovers after repair', t => {
  const f = fixture(t); f.world.onlineByRid.delete(f.target.rid); const original = f.repo.loadModule<any>(f.target.rid, 'dungeon', undefined);
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='dungeon'", JSON.stringify({...original, his: {1080030: {count: -1}}}), f.target.rid);
  const before = f.state(); for (const type of types) assert.equal(f.call(type).total, 1); assert.deepEqual(f.state(), before);
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='dungeon'", JSON.stringify(original), f.target.rid); f.world.invalidateRank();
  for (const type of types) assert.equal(f.call(type).total, 2);
});

test('country rank sees unmarked and retained growth then successful retry and offline release', t => {
  const f = fixture(t); assert.equal(f.call().list[0].val1, 30); f.target.read<any>('dungeon').his[1080040] = history(1080040);
  const direct = f.state(); assert.equal(f.call().list[0].val1, 40); assert.deepEqual(f.state(), direct);
  f.target.markDirty('dungeon'); f.world.onlineByRid.delete(f.target.rid); f.world.retainUnsavedPlayer(f.target);
  const save = f.repo.saveModule.bind(f.repo); let unavailable = true;
  f.repo.saveModule = (...args) => {save(...args); if (unavailable && args[0] === f.target.rid && args[1] === 'dungeon') throw Error('country write-after unavailable');};
  (f.world as any).tick(); assert.equal(f.repo.loadModule<any>(f.target.rid, 'dungeon', undefined).his[1080040], undefined);
  const pending = f.state(); assert.equal(f.call().list[0].val1, 40); assert.deepEqual(f.state(), pending);
  unavailable = false; (f.world as any).tick(); assert.equal(f.repo.loadModule<any>(f.target.rid, 'dungeon', undefined).his[1080040].count, 1);
  const persisted = f.state(); assert.equal(f.call().list[0].val1, 40); assert.deepEqual(f.state(), persisted);
});

test('offline country rank retains its thirty-second cache then refreshes changed SQL', t => {
  const f = fixture(t); f.world.onlineByRid.delete(f.target.rid); t.mock.method(Date, 'now', () => 1800000000000);
  assert.equal(f.call().list[0].val1, 30); const save = f.repo.loadModule<any>(f.target.rid, 'dungeon', undefined); save.his[1080040] = history(1080040);
  f.repo.saveModule(f.target.rid, 'dungeon', save); assert.equal(f.call().list[0].val1, 30);
  t.mock.method(Date, 'now', () => 1800000030000); assert.equal(f.call().list[0].val1, 40);
});

test('returned offline country scores and preview history cannot mutate the next cached snapshot', t => {
  const f = fixture(t); f.world.onlineByRid.delete(f.target.rid); const before = f.state();
  const view = f.world.rankEntries('country').find(e => e.player.rid === f.target.rid)!;
  view.countryClears[0] = 599; view.countryClears.pop(); view.player.row.name = '外部修改';
  getDungeonSave(view.player).his[1080030].count = 0;
  const next = f.world.rankEntries('country').find(e => e.player.rid === f.target.rid)!;
  assert.deepEqual(next.countryClears, targetScores); assert.equal(next.player.name, f.target.name);
  assert.equal(f.call(21).list[0].val1, 30); assert.equal(f.call(24).list[0].val1, 55); assert.deepEqual(f.state(), before);
});

test('one queued batch shares all four country projections while later batches see unmarked growth', async t => {
  const f = fixture(t), original = f.world.rankEntries.bind(f.world), scopes: unknown[] = [];
  f.world.rankEntries = ((...args: unknown[]) => {scopes.push(args[0]); return Reflect.apply(original, f.world, args);}) as World['rankEntries'];
  const work = types.map(type => f.queue(type)); assert.equal(f.packets.length, 0); f.target.read<any>('dungeon').his[1080040] = history(1080040);
  const before = f.state(); await Promise.all(work); assert.deepEqual(scopes, ['country']); assert.equal(f.packets.length, 4);
  for (const [i, type] of types.entries()) assert.equal(f.packets.find(p => p.data.type === type)!.data.list[0].val1, i === 0 ? 40 : targetScores[i]);
  assert.deepEqual(f.state(), before); f.target.read<any>('dungeon').his[1080050] = history(1080050);
  await f.queue(21); assert.equal(f.packets.at(-1)!.data.list[0].val1, 50); assert.deepEqual(scopes, ['country', 'country']);
});
