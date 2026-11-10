import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ArenaModule, getArenaSave} from '../src/game/modules/arena.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {RankModule} from '../src/game/modules/rank.ts';
import {computeFightCapacity, buildLooks} from '../src/game/modules/role.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';
import {uniqueRankTitleAllowed, settleRankTitles} from '../src/game/services/rankTitles.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never);
  t.after(() => {world.stop(); db.close();});
  const add = (name: string, zoneId = 1) => {
    const account = repo.findOrCreateAccount({account: name, zoneId});
    const player = world.createPlayer(repo.createRole({accountId: account.id, zoneId, name, lev: 200, career: 1, sex: 1, realm: 1, gold: 0}));
    player.set('hero', {heroes: [createHero(105010, 1, 40, 10)], next_id: 2, max_num: 100, buy_count: 0});
    player.set('formation', {pos: {1: 1}});
    player.flush(true);
    return player;
  };
  const own = add('竞技场查询'), target = add('竞技场对手'), foreign = add('竞技场外区', 2);
  world.onlineByRid.set(own.rid, {player: own} as never);
  world.onlineByRid.set(target.rid, {player: target} as never);
  const state = () => structuredClone({roles: db.all('SELECT * FROM role ORDER BY rid'),
    modules: db.all('SELECT * FROM role_module ORDER BY rid,module'),
    players: [own, target, foreign].map(player => ({dirty: player.dirtyCount, arena: player.peek('arena')}))});
  return {db, repo, world, own, target, foreign, add, state};
}

function profileLook(head: number) {
  return {cur: {title: 0, frame: 10000000, head, figure: 0, bubble: 20000001},
    owned: {title: [], frame: [10000000], head: [100001, 100002], figure: [], bubble: [20000001]},
    expire: {title: {}, frame: {}, head: {}, figure: {}, bubble: {}}};
}

test('profile rows read no modules and isolate row and appearance while direct online changes refresh', t => {
  const f = fixture(t); f.target.set('look', profileLook(100001)); assert.ok(f.target.flush(true));
  const read = f.target.read.bind(f.target), batch = f.target.readMany.bind(f.target);
  f.target.read = () => {throw Error('profile row must not read a module');};
  f.target.readMany = () => {throw Error('profile row must not batch modules');};
  const entries = f.world.rankEntries('profile');
  assert.deepEqual(entries.map(e => e.player.rid), [f.own.rid, f.target.rid]); assert.ok(entries.every(e => Object.keys(e).join(',') === 'player'));
  f.target.read = read; f.target.readMany = batch;
  const first = entries.find(e => e.player.rid === f.target.rid)!;
  assert.equal(buildLooks(first.player).find(l => l.key === 1)?.val, 100001);
  f.target.row.name = '即时角色信息'; f.target.read<any>('look').cur.head = 100002;
  const before = f.state(), next = f.world.rankEntries('profile').find(e => e.player.rid === f.target.rid)!;
  assert.equal(first.player.name, '竞技场对手'); assert.equal(buildLooks(first.player).find(l => l.key === 1)?.val, 100001);
  assert.equal(next.player.name, '即时角色信息'); assert.equal(buildLooks(next.player).find(l => l.key === 1)?.val, 100002);
  next.player.row.name = '调用者污染'; next.player.read<any>('look').cur.head = 100001;
  assert.equal(f.target.name, '即时角色信息'); assert.equal(f.target.read<any>('look').cur.head, 100002); assert.deepEqual(f.state(), before);
});

test('profile offline metadata and selected appearance retain expiry and cannot be poisoned by callers', t => {
  const f = fixture(t); f.target.set('look', profileLook(100001)); assert.ok(f.target.flush(true)); f.world.onlineByRid.delete(f.target.rid);
  let time = 1800000000000; t.mock.method(Date, 'now', () => time);
  const entry = () => f.world.rankEntries('profile').find(e => e.player.rid === f.target.rid)!;
  const first = entry(); assert.equal(buildLooks(first.player).find(l => l.key === 1)?.val, 100001);
  first.player.row.name = '离线污染'; first.player.read<any>('look').cur.head = 100002;
  f.repo.updateRoleFields(f.target.rid, {name: '已保存新身份'}); f.repo.saveModule(f.target.rid, 'look', profileLook(100002)); time += 29999;
  assert.equal(entry().player.name, '竞技场对手'); assert.equal(buildLooks(entry().player).find(l => l.key === 1)?.val, 100001);
  time++; const before = f.state(); assert.equal(entry().player.name, '已保存新身份'); assert.equal(buildLooks(entry().player).find(l => l.key === 1)?.val, 100002); assert.deepEqual(f.state(), before);
});

test('profile initial row-clone rejection retries only a matching repaired identity without rescanning', t => {
  const f = fixture(t), all = f.repo.allRoles.bind(f.repo); let scans = 0;
  f.repo.allRoles = (...args) => {scans++; return all(...args);};
  Object.defineProperty(f.target.row, 'profileCloneFailure', {enumerable: true, configurable: true, value() {}});
  const ids = () => f.world.rankEntries('profile').map(e => e.player.rid);
  assert.deepEqual(ids(), [f.own.rid]); delete (f.target.row as any).profileCloneFailure;
  f.world.onlineByRid.set(f.target.rid, {player: f.foreign} as never); assert.deepEqual(ids(), [f.own.rid]);
  f.world.onlineByRid.set(f.target.rid, {player: f.target} as never); const before = f.state();
  assert.deepEqual(ids(), [f.own.rid, f.target.rid]); assert.equal(scans, 1); assert.deepEqual(f.state(), before);
});

test('profile retained appearance remains current through failed saves and successful offline release', t => {
  const f = fixture(t); f.target.set('look', profileLook(100001)); assert.ok(f.target.flush(true));
  f.world.onlineByRid.delete(f.target.rid); f.world.retainUnsavedPlayer(f.target);
  const head = () => buildLooks(f.world.rankEntries('profile').find(e => e.player.rid === f.target.rid)!.player).find(l => l.key === 1)?.val;
  assert.equal(head(), 100001); f.target.read<any>('look').cur.head = 100002; f.target.markDirty('look'); assert.equal(head(), 100002);
  const save = f.repo.saveModule.bind(f.repo); let unavailable = true;
  f.repo.saveModule = (rid, key, value) => {if (unavailable && rid === f.target.rid && key === 'look') throw Error('profile save unavailable'); save(rid, key, value);};
  (f.world as any).tick(); assert.equal(head(), 100002); assert.equal(f.repo.loadModule<any>(f.target.rid, 'look', undefined).cur.head, 100001);
  unavailable = false; (f.world as any).tick(); const before = f.state();
  assert.equal(head(), 100002); assert.equal(f.repo.loadModule<any>(f.target.rid, 'look', undefined).cur.head, 100002); assert.deepEqual(f.state(), before);
});

test('complete power snapshots retain frozen 903-hero sources and their unread old values', t => {
  const f = fixture(t), heroes = Array.from({length: 903}, (_, i) => createHero([105010, 205010, 305010, 405010, 105020, 205020][i % 6], i + 1, 150, 10));
  const saved = {heroes, next_id: 904, max_num: 950, buy_count: 0};
  f.target.set('hero', saved); f.target.set('formation', {pos: {1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6}}); assert.ok(f.target.flush(true));
  const expected = computeFightCapacity(previewPlayer(f.target), data), before = f.state();
  const freeze = (value: any) => {if (!value || typeof value !== 'object' || Object.isFrozen(value)) return; Object.values(value).forEach(freeze); Object.freeze(value);};
  freeze(saved);
  const first = f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)!;
  assert.equal(first.fc, expected); first.player.read<any>('hero').heroes[0].lev = 1;
  assert.equal(heroes[0].lev, 150); assert.deepEqual(f.state(), before);
  const replacement = structuredClone(saved); replacement.heroes[0].lev = 160; f.target.set('hero', replacement);
  assert.ok(f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)!.fc > first.fc);
  assert.equal(first.player.read<any>('hero').heroes[902].lev, 150);
});

test('a later cached-module getter cannot change the captured hero equipment used by a power snapshot', t => {
  const f = fixture(t), hero = f.target.read<any>('hero').heroes[0];
  hero.eqm_list = [{id: 1000, base_id: 5001010, pos: 1}];
  const expected = computeFightCapacity(previewPlayer(f.target), data); let reads = 0;
  const title = {};
  Object.defineProperty(title, 'owned', {enumerable: true, get() {reads++; hero.eqm_list[0].base_id = 5002010; return {};}});
  f.target.set('title', title); const before = f.state();
  const entry = f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)!;
  assert.equal(entry.fc, expected); assert.equal(reads, 1);
  assert.equal(entry.player.read<any>('hero').heroes[0].eqm_list[0].base_id, 5001010);
  assert.equal(hero.eqm_list[0].base_id, 5002010); assert.deepEqual(f.state(), before);
});

for (const scope of ['full', 'arena', 'campaign', 'fc', 'runningMan', 'titles', 'yanshan']) {
  test(`${scope} retries an initially unreadable matching live source in creation order without rescanning offline roles`, t => {
    const f = fixture(t), last = f.add('末位角色'), read = f.target.read.bind(f.target), batch = f.target.readMany.bind(f.target);
    const all = f.repo.allRoles.bind(f.repo); let scans = 0, broken = true;
    f.repo.allRoles = (...args) => {scans++; return all(...args);};
    f.target.read = ((key: string) => {if (broken) throw Error('temporarily unreadable source'); return read(key);}) as Player['read'];
    f.target.readMany = keys => {if (broken) throw Error('temporarily unreadable source'); return batch(keys);};
    const entries = () => Reflect.apply(f.world.rankEntries, f.world, scope === 'full' ? [] : [scope]) as {player: Player}[];
    assert.deepEqual(entries().map(e => e.player.rid), [f.own.rid, last.rid]);
    broken = false; f.world.onlineByRid.set(f.target.rid, {player: f.foreign} as never);
    assert.deepEqual(entries().map(e => e.player.rid), [f.own.rid, last.rid], 'a stale foreign identity cannot repair the missing row');
    f.world.onlineByRid.set(f.target.rid, {player: f.target} as never); const before = f.state();
    const recovered = entries(); assert.deepEqual(recovered.map(e => e.player.rid), [f.own.rid, f.target.rid, last.rid]);
    const row = recovered.find(e => e.player.rid === f.target.rid)!;
    row.player.row.name = '调用者污染'; row.player.read<any>('hero').heroes[0].lev = 1;
    assert.equal(entries().find(e => e.player.rid === f.target.rid)?.player.name, f.target.name);
    assert.equal(f.target.read<any>('hero').heroes[0].lev, 40); assert.deepEqual(f.state(), before);
    broken = true; assert.deepEqual(entries().map(e => e.player.rid), [f.own.rid, last.rid]);
    assert.equal(scans, 1);
  });
}

test('initially rejected offline power rows wait for expiry or explicit invalidation before retrying repaired SQL', t => {
  const f = fixture(t); f.world.onlineByRid.delete(f.target.rid); const valid = f.target.read('hero');
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='hero'", JSON.stringify({heroes: 'damaged'}), f.target.rid);
  let time = 1800000000000; t.mock.method(Date, 'now', () => time);
  const includesTarget = () => f.world.rankEntries('fc').some(e => e.player.rid === f.target.rid);
  assert.equal(includesTarget(), false);
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='hero'", JSON.stringify(valid), f.target.rid);
  time += 29999; assert.equal(includesTarget(), false);
  time++; assert.equal(includesTarget(), true);
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='hero'", JSON.stringify({heroes: 'damaged'}), f.target.rid);
  f.world.invalidateRank(); assert.equal(includesTarget(), false);
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='hero'", JSON.stringify(valid), f.target.rid);
  f.world.invalidateRank(); assert.equal(includesTarget(), true);
});

test('arena projection returns only its declared score, matches full ranking and leaves defaults/pending saves untouched', t => {
  const f = fixture(t);
  getArenaSave(f.target).point = 1200;
  const before = f.state(), full = f.world.rankEntries();
  const entries = f.world.rankEntries('arena');
  assert.deepEqual(entries.map(e => [e.player.rid, e.arenaPoint]), full.map(e => [e.player.rid, e.arenaPoint]));
  for (const entry of entries) assert.deepEqual(Object.keys(entry).sort(), ['arenaPoint', 'player']);
  assert.deepEqual(f.state(), before);
  assert.ok(f.world.rankEntries().every(e => typeof e.fc === 'number' && typeof e.stage === 'number'));
});

test('campaign packets read only their actual stage and profile instead of unrelated cultivation or dungeon history', t => {
  const f = fixture(t), handlers = new Map<number, Function>(), packets: any[] = [];
  f.target.set('hangup', {cur_id: 30, passCount: 29, last_time: 1, reward_ids: [], free_used: 0, buy_used: 0});
  f.own.set('hangup', {cur_id: 12, passCount: 11, last_time: 1, reward_ids: [], free_used: 0, buy_used: 0});
  const read = f.target.read.bind(f.target), batch = f.target.readMany.bind(f.target), forbidden = ['hero', 'dungeon', 'arena', 'dgn', 'rgman'];
  f.target.read = ((key: string) => {assert.ok(!forbidden.includes(key), key); return read(key);}) as Player['read'];
  f.target.readMany = keys => {assert.ok(!keys.some(key => forbidden.includes(key))); return batch(keys);};
  new RankModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const session = {player: f.own, send: (cmd: number, value: unknown) => packets.push({cmd, value})}, before = f.state();
  handlers.get(15001)!({world: f.world, session, cmd: 15001, data: {type: 3, page: 1, num: 20}});
  const packet = packets.findLast(p => p.cmd === 15001).value;
  assert.equal(packet.list.find((r: any) => r.id === f.target.rid)?.val1, 30);
  assert.equal(packet.self_val1, 12); assert.equal(packet.desc, '12关'); assert.deepEqual(f.state(), before);
});

test('a legitimate campaign score is independent of malformed unrelated pending hero data', t => {
  const f = fixture(t), handlers = new Map<number, Function>(), packets: any[] = [];
  f.target.set('hangup', {cur_id: 30, passCount: 29, last_time: 1, reward_ids: [], free_used: 0, buy_used: 0});
  f.target.set('hero', {heroes: 'damaged', next_id: 2, max_num: 100, buy_count: 0});
  new RankModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const session = {player: f.own, send: (cmd: number, value: unknown) => packets.push({cmd, value})}, before = f.state();
  handlers.get(15001)!({world: f.world, session, cmd: 15001, data: {type: 3, page: 1, num: 20}});
  assert.equal(packets.findLast(p => p.cmd === 15001).value.list.find((r: any) => r.id === f.target.rid)?.val1, 30);
  assert.deepEqual(f.state(), before); assert.equal(f.target.read<any>('hero').heroes, 'damaged');
});

test('campaign projections preserve exact full scores and keep missing defaults local', t => {
  const f = fixture(t), before = f.state();
  const expected = f.world.rankEntries().map(e => [e.player.rid, e.stage]);
  const entries = f.world.rankEntries('campaign');
  assert.deepEqual(entries.map(e => [e.player.rid, e.stage]), expected);
  assert.ok(entries.every(e => Object.keys(e).sort().join(',') === 'player,stage'));
  assert.equal(f.target.peek('hangup'), undefined); assert.deepEqual(f.state(), before);
  f.repo.saveModule(f.target.rid, 'hangup', {cur_id: 34, last_time: 1, reward_ids: [], free_used: 0, buy_used: 0});
  assert.equal(f.world.rankEntries('campaign').find(e => e.player.rid === f.target.rid)?.stage, 34);
});

test('campaign online and retained progress refresh without a dirty hint while returned rows stay detached', t => {
  const f = fixture(t); f.target.set('hangup', {cur_id: 12, last_time: 1, reward_ids: [], free_used: 0, buy_used: 0});
  const first = f.world.rankEntries('campaign').find(e => e.player.rid === f.target.rid)!;
  f.target.read<any>('hangup').cur_id = 30; f.target.row.name = '即时主线';
  const before = f.state(), next = f.world.rankEntries('campaign').find(e => e.player.rid === f.target.rid)!;
  assert.equal(next.stage, 30); assert.equal(next.player.name, '即时主线');
  assert.equal(first.stage, 12); assert.equal(first.player.read<any>('hangup').cur_id, 12);
  next.player.read<any>('hangup').cur_id = 999; next.player.row.name = '污染';
  assert.equal(f.target.read<any>('hangup').cur_id, 30); assert.deepEqual(f.state(), before);
  f.world.onlineByRid.delete(f.target.rid); f.world.retainUnsavedPlayer(f.target);
  f.target.read<any>('hangup').cur_id = 40;
  assert.equal(f.world.rankEntries('campaign').find(e => e.player.rid === f.target.rid)?.stage, 40);
});

test('campaign offline snapshots retain the thirty-second boundary and cannot be polluted by callers', t => {
  const f = fixture(t); f.target.set('hangup', {cur_id: 12, last_time: 1, reward_ids: [], free_used: 0, buy_used: 0}); assert.ok(f.target.flush(true));
  f.world.onlineByRid.delete(f.target.rid); t.mock.method(Date, 'now', () => 1800000000000);
  const first = f.world.rankEntries('campaign').find(e => e.player.rid === f.target.rid)!;
  first.player.read<any>('hangup').cur_id = 999;
  f.repo.saveModule(f.target.rid, 'hangup', {cur_id: 30, last_time: 1, reward_ids: [], free_used: 0, buy_used: 0});
  const cached = f.world.rankEntries('campaign').find(e => e.player.rid === f.target.rid)!;
  assert.equal(cached.stage, 12); assert.equal(cached.player.read<any>('hangup').cur_id, 12);
  t.mock.method(Date, 'now', () => 1800000030000);
  assert.equal(f.world.rankEntries('campaign').find(e => e.player.rid === f.target.rid)?.stage, 30);
  f.repo.saveModule(f.target.rid, 'hangup', {cur_id: 40, last_time: 1, reward_ids: [], free_used: 0, buy_used: 0}); f.world.invalidateRank();
  assert.equal(f.world.rankEntries('campaign').find(e => e.player.rid === f.target.rid)?.stage, 40);
});

test('arena score never reads unrelated cultivation or history modules, even with large saves', t => {
  const f = fixture(t);
  f.target.set('dungeon', {his: Object.fromEntries(Array.from({length: 1000}, (_, i) => [1010001 + i, {count: 1}]))});
  const read = f.target.read.bind(f.target), batch = f.target.readMany.bind(f.target);
  f.target.read = ((key: string) => {assert.equal(key, 'arena'); return read(key);}) as Player['read'];
  f.target.readMany = keys => {assert.deepEqual(keys, ['arena']); return batch(keys);};
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1000);
});

test('a missing online arena module is not negatively cached across score queries', t => {
  const f = fixture(t);
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1000);
  assert.equal(f.target.peek('arena'), undefined);
  f.repo.saveModule(f.target.rid, 'arena', {point: 1500, free_count: 3, buy_count: 0, seed: 1, logs: []});
  const before = f.state();
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1500);
  // Reading an existing SQL module may populate the real read cache. It must
  // neither create defaults nor alter the persisted value or dirty markers.
  before.players[1].arena = f.repo.loadModule(f.target.rid, 'arena', null);
  assert.deepEqual(f.state(), before);
});

test('arena projection sees direct online and retained failed-save changes without a dirty marker or cache expiry', t => {
  const f = fixture(t);
  getArenaSave(f.target).point = 1100;
  const first = f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)!;
  getArenaSave(f.target).point = 1300;
  f.target.row.name = '即时擂台名';
  const before = f.state(), second = f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)!;
  assert.equal(second.arenaPoint, 1300); assert.equal(second.player.name, '即时擂台名');
  assert.equal(first.arenaPoint, 1100); assert.equal(first.player.name, '竞技场对手');
  assert.deepEqual(f.state(), before);
  f.world.onlineByRid.delete(f.target.rid); f.world.retainUnsavedPlayer(f.target);
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1300);
  getArenaSave(f.target).point = 1500;
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1500);
});

test('arena snapshots deeply isolate rows, nested logs, other modules and subsequent online/offline readers', t => {
  const f = fixture(t);
  f.world.onlineByRid.delete(f.target.rid);
  f.target.set('arena', {...getArenaSave(f.target), logs: [{s_looks: [{key: 1, val: 5, str: ''}]}]});
  f.target.flush(true);
  const before = f.state();
  for (const player of [f.own, f.target]) {
    const entry = f.world.rankEntries('arena').find(e => e.player.rid === player.rid)!;
    entry.player.row.name = '污染';
    entry.player.read<any>('hero').heroes[0].lev = 1;
    getArenaSave(entry.player).point = 9999;
    if (player === f.target) getArenaSave(entry.player).logs[0].s_looks[0].val = 999;
    assert.throws(() => entry.player.flush(), /cannot save/);
    const next = f.world.rankEntries('arena').find(e => e.player.rid === player.rid)!;
    assert.equal(next.player.name, player.name); assert.equal(next.arenaPoint, 1000);
    assert.equal(next.player.read<any>('hero').heroes[0].lev, 40);
    if (player === f.target) assert.equal(getArenaSave(next.player).logs[0].s_looks[0].val, 5);
  }
  assert.deepEqual(f.state(), before);
});

test('arena offline snapshot retains the thirty-second boundary and invalidation independently of the full snapshot', t => {
  const f = fixture(t);
  f.world.onlineByRid.delete(f.target.rid);
  t.mock.method(Date, 'now', () => 1800000000000);
  let scans = 0;
  const all = f.repo.allRoles.bind(f.repo);
  f.repo.allRoles = (...args) => {scans++; return all(...args);};
  f.world.rankEntries();
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1000);
  f.repo.saveModule(f.target.rid, 'arena', {...getArenaSave(f.target), point: 1400});
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1000);
  assert.equal(scans, 2);
  t.mock.method(Date, 'now', () => 1800000030000);
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1400);
  f.repo.saveModule(f.target.rid, 'arena', {...getArenaSave(f.target), point: 1600});
  f.world.invalidateRank();
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1600);
  assert.equal(f.world.rankEntries().find(e => e.player.rid === f.target.rid)?.arenaPoint, 1600);
});

test('arena projection rejects mismatched online/pending identities and isolates unreadable roles', t => {
  const f = fixture(t);
  getArenaSave(f.foreign).point = 9999;
  f.world.onlineByRid.set(f.target.rid, {player: f.foreign} as never);
  const before = f.state();
  const entries = f.world.rankEntries('arena');
  assert.deepEqual(entries.map(e => e.player.rid), [f.own.rid, f.target.rid]);
  assert.equal(entries.find(e => e.player.rid === f.target.rid)?.arenaPoint, 1000);
  assert.deepEqual(f.state(), before);
  f.world.onlineByRid.set(f.target.rid, {player: f.target} as never);
  f.target.read = () => {throw Error('unreadable role');};
  f.target.readMany = () => {throw Error('unreadable role');};
  assert.deepEqual(f.world.rankEntries('arena').map(e => e.player.rid), [f.own.rid]);
  f.world.invalidateRank();
  assert.deepEqual(f.world.rankEntries('arena').map(e => e.player.rid), [f.own.rid]);
});

test('arena snapshot invalidation includes new logins, uses saved logout scores and survives a fresh world', t => {
  const f = fixture(t);
  f.world.rankEntries('arena'); f.world.rankEntries();
  const newcomer = f.add('竞技场新登录');
  getArenaSave(newcomer).point = 1700;
  const session = {player: newcomer};
  f.world.addOnline(session as never);
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === newcomer.rid)?.arenaPoint, 1700);
  newcomer.flush(true);
  f.world.removeOnline(session as never);
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === newcomer.rid)?.arenaPoint, 1700);
  const cold = new World(f.world.deps);
  t.after(() => cold.stop());
  assert.equal(cold.rankEntries('arena').find(e => e.player.rid === newcomer.rid)?.arenaPoint, 1700);
  assert.equal(cold.rankEntries().find(e => e.player.rid === newcomer.rid)?.arenaPoint, 1700);
});

test('arena panel requests the narrow projection and preserves stable ties, online score updates and absent self position', t => {
  const f = fixture(t), packets: any[] = [];
  const session = {player: f.own, world: f.world, send: (cmd: number, value: unknown) => packets.push({cmd, value})};
  // Keep real opponents out of this panel fixture; ranking still includes all same-zone roles.
  getArenaSave(f.own).opponent_ids = [];
  const rank = f.world.rankEntries.bind(f.world), scopes: unknown[] = [];
  f.world.rankEntries = ((scope?: 'arena') => {scopes.push(scope); return scope ? rank(scope) : rank();}) as World['rankEntries'];
  const panel = () => {
    new ArenaModule().pushInfo({session, world: f.world} as never);
    return packets.findLast(p => p.cmd === 14201).value;
  };
  assert.equal(panel().pos, 1);
  getArenaSave(f.target).point = 1200;
  assert.equal(panel().pos, 2);
  assert.deepEqual(scopes, ['arena', 'arena']);
  f.world.rankEntries = (() => []) as World['rankEntries'];
  assert.equal(panel().pos, 0);
});

test('power projection omits history and unrelated rank modules while preserving exact power and immediate growth', t => {
  const f = fixture(t), forbidden = ['dungeon', 'hangup', 'arena', 'rgman'];
  const full = f.world.rankEntries().find(e => e.player.rid === f.target.rid)!;
  const read = f.target.read.bind(f.target), batch = f.target.readMany.bind(f.target);
  f.target.read = ((key: string) => {assert.ok(!forbidden.includes(key), key); return read(key);}) as Player['read'];
  f.target.readMany = keys => {assert.ok(!keys.some(key => forbidden.includes(key))); return batch(keys);};
  const first = f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)!;
  assert.deepEqual(Object.keys(first).sort(), ['fc', 'player']);
  assert.equal(first.fc, full.fc);
  read<any>('hero').heroes[0].lev = 80;
  const next = f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)!;
  assert.ok(next.fc > first.fc);
  assert.equal(next.fc, computeFightCapacity(previewPlayer(f.target), data));
  next.player.read<any>('hero').heroes[0].lev = 1;
  assert.equal(read<any>('hero').heroes[0].lev, 80);
  assert.equal(first.player.read<any>('hero').heroes[0].lev, 40);
});

test('power offline scores keep thirty-second snapshots and all projection scopes invalidate together', t => {
  const f = fixture(t);
  f.world.onlineByRid.delete(f.target.rid);
  t.mock.method(Date, 'now', () => 1800000000000);
  const first = f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)!;
  f.target.read<any>('hero').heroes[0].lev = 80; f.target.markDirty('hero'); f.target.flush(true);
  first.player.row.name = '隔离'; first.player.read<any>('hero').heroes[0].lev = 1;
  const cached = f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)!;
  assert.equal(cached.fc, first.fc); assert.equal(cached.player.name, '竞技场对手');
  assert.equal(cached.player.read<any>('hero').heroes[0].lev, 40);
  t.mock.method(Date, 'now', () => 1800000030000);
  const fresh = f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)!;
  assert.ok(fresh.fc > first.fc);
  f.world.rankEntries(); f.world.rankEntries('arena');
  f.target.read<any>('hero').heroes[0].lev = 100; getArenaSave(f.target).point = 1800;
  f.world.retainUnsavedPlayer(f.target);
  const expected = computeFightCapacity(previewPlayer(f.target), data);
  assert.equal(f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)?.fc, expected);
  assert.equal(f.world.rankEntries().find(e => e.player.rid === f.target.rid)?.fc, expected);
  assert.equal(f.world.rankEntries('arena').find(e => e.player.rid === f.target.rid)?.arenaPoint, 1800);
});

test('real15001 power/arena packets match full projections across pages and leave authoritative state untouched', t => {
  const f = fixture(t), handlers = new Map<number, Function>(), packets: any[] = [];
  getArenaSave(f.target).point = 1400;
  f.target.read<any>('hero').heroes[0].lev = 80;
  new RankModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const session = {player: f.own, send: (cmd: number, value: unknown) => packets.push({cmd, value})};
  const call = (type: number, page: number) => {
    handlers.get(15001)!({world: f.world, session, cmd: 15001, data: {type, page, num: 1}});
    return packets.findLast(p => p.cmd === 15001).value;
  };
  const rank = f.world.rankEntries.bind(f.world), before = f.state();
  for (const type of [2, 7]) for (const page of [1, 2, 99]) {
    const actual = call(type, page);
    f.world.rankEntries = (() => rank()) as World['rankEntries'];
    assert.deepEqual(actual, call(type, page));
    f.world.rankEntries = rank;
  }
  assert.deepEqual(f.state(), before);
});

test('power projection independently skips unreadable roles and ignores foreign online identities', t => {
  const f = fixture(t);
  f.world.onlineByRid.set(f.target.rid, {player: f.foreign} as never);
  assert.equal(f.world.rankEntries('fc').find(e => e.player.rid === f.target.rid)?.player.name, '竞技场对手');
  f.world.onlineByRid.set(f.target.rid, {player: f.target} as never);
  f.target.read = () => {throw Error('unreadable cultivation');};
  f.target.readMany = () => {throw Error('unreadable cultivation');};
  assert.deepEqual(f.world.rankEntries('fc').map(e => e.player.rid), [f.own.rid]);
  f.world.invalidateRank();
  assert.deepEqual(f.world.rankEntries('fc').map(e => e.player.rid), [f.own.rid]);
});

test('title and normal-tower projections match full legacy progress without migrating or cloning history', t => {
  const f = fixture(t);
  f.target.set('dungeon', {his: Object.fromEntries(Array.from({length: 1000}, (_, i) => [1010001 + i, {count: 1}])), endlessAward: [20]});
  const before = f.state(), dungeon = structuredClone(f.target.read('dungeon'));
  const full = f.world.rankEntries().find(e => e.player.rid === f.target.rid)!;
  const title = f.world.rankEntries('titles').find(e => e.player.rid === f.target.rid)!;
  assert.deepEqual([title.fc, title.arenaPoint, title.runningMan], [full.fc, full.arenaPoint, full.runningMan]);
  assert.deepEqual(Object.keys(title).sort(), ['arenaPoint', 'fc', 'player', 'runningMan']);
  assert.equal(f.world.rankEntries('runningMan').find(e => e.player.rid === f.target.rid)?.runningMan, 1000);
  assert.deepEqual(f.target.read('dungeon'), dungeon); assert.deepEqual(f.state(), before);
  const first = title.runningMan;
  f.target.read<any>('dungeon').his[1011200] = {count: 1};
  assert.equal(f.world.rankEntries('titles').find(e => e.player.rid === f.target.rid)?.runningMan, 1200);
  assert.equal(title.runningMan, first);
});

test('unique tower wear checks avoid unrelated power and timed arena wear retains its existing qualification contract', t => {
  const f = fixture(t);
  f.own.set('dungeon', {his: {1010002: {count: 1}}}); f.target.set('dungeon', {his: {1010001: {count: 1}}});
  getArenaSave(f.own).point = 1500;
  for (const player of [f.own, f.target]) {
    const read = player.read.bind(player);
    player.read = ((key: string) => {assert.notEqual(key, 'hero', 'unique qualification must not calculate power'); return read(key);}) as Player['read'];
  }
  assert.equal(uniqueRankTitleAllowed(f.world, f.own, 3000003), true);
  assert.equal(uniqueRankTitleAllowed(f.world, f.target, 3000003), false);
  assert.equal(uniqueRankTitleAllowed(f.world, f.own, 3000002), true);
  // The configured arena title is timed, not unique; existing ownership may
  // remain wearable after losing first place until its original deadline.
  assert.equal(uniqueRankTitleAllowed(f.world, f.target, 3000002), true);
});

test('title reconciliation uses its declared projection and leaves unrelated progress modules unread', t => {
  const f = fixture(t), rank = f.world.rankEntries.bind(f.world), scopes: unknown[] = [];
  for (const player of [f.own, f.target]) {
    const read = player.read.bind(player), batch = player.readMany.bind(player);
    player.read = ((key: string) => {assert.ok(!['hangup', 'rgman'].includes(key)); return read(key);}) as Player['read'];
    player.readMany = keys => {assert.ok(!keys.some(k => ['dungeon', 'hangup', 'rgman'].includes(k))); return batch(keys);};
  }
  f.world.rankEntries = ((scope: 'titles') => {scopes.push(scope); assert.equal(scope, 'titles'); return rank(scope);}) as World['rankEntries'];
  assert.equal(settleRankTitles(f.world, [f.own]), true);
  assert.deepEqual(scopes, ['titles']);
  assert.ok(f.repo.loadModule<any>(f.own.rid, 'title', null).owned['3000001']);
  assert.ok(f.repo.loadModule<any>(f.own.rid, 'title', null).owned['3000002']);
});
