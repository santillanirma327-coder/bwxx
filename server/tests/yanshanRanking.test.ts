import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RankModule } from '../src/game/modules/rank.ts';
import { YanshanModule, getYanshanSave, ysyjRankOf } from '../src/game/modules/yanshan.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { countItem } from '../src/game/services/item.ts';
import { previewPlayer } from '../src/game/services/previewPlayer.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never);
  t.after(() => {world.stop(); db.close();});
  const players: Player[] = [], packets: any[] = [], handlers = new Map<number, any>();
  let invalidations = 0;
  world.now = () => 1795000000;
  const invalidate = world.invalidateRank.bind(world);
  world.invalidateRank = () => {invalidations++; invalidate();};
  const session: any = { player: undefined, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  for (const module of [new RankModule(), new YanshanModule()]) module.register({ on: (cmd, h) => handlers.set(cmd, h) });
  const add = (difficulty?: number, stars = 0, zoneId = 1, lev = 220) => {
    const account = repo.findOrCreateAccount({ account: 'ys-rank-' + players.length, zoneId });
    const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId, name: 'Rank' + players.length, lev, career: 0, sex: 1, realm: 0, gold: 0 }));
    if (difficulty !== undefined) {
      const s = getYanshanSave(p); s.opened = 1; s.difficulty = difficulty;
      s.rounds[difficulty] = { cond: {}, stars: {}, passed: {}, firstGot: {}, starClaimed: [], passClaimed: 0 };
      for (let b = 1; b <= 10; b++) { s.rounds[difficulty].stars[b] = Math.min(3, Math.max(0, stars)); stars -= 3; }
      p.markDirty('yanshan'); assert.ok(p.flush(true));
    }
    players.push(p); session.player ??= p;
    world.onlineByRid.set(p.rid, p === session.player ? session : {player: p} as any);
    return p;
  };
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const rank = (page = 1, num = 20) => call(15001, { type: 26, page, num });
  const state = () => structuredClone({roles: db.all('SELECT * FROM role ORDER BY rid'),
    modules: db.all('SELECT * FROM role_module ORDER BY rid,module'), globals: db.all('SELECT * FROM global_kv ORDER BY k'),
    dirty: players.map(player => player.dirtyCount)});
  return { db, repo, players, world, session, add, call, rank, state, invalidations: () => invalidations };
}

test('native board 26 orders difficulty before stars and stable role ID; own rank survives pagination', t => {
  const f = fixture(t), own = f.add(0, 30), high = f.add(1, 0), first = f.add(0, 30), second = f.add(0, 12);
  const r = f.rank(1, 2); assert.equal(r.total, 4); assert.deepEqual(r.list.map((r: any) => r.id), [high.rid, own.rid]);
  assert.deepEqual(r.list.map((r: any) => [r.val1, r.val2]), [[1, 0], [0, 30]]);
  assert.equal(r.self_rank, 2); assert.equal(r.self_val1, 0); assert.equal(r.self_val2, 30); assert.equal(r.is_worship, 1);
  const next = f.rank(2, 2); assert.deepEqual(next.list.map((r: any) => [r.id, r.rank]), [[first.rid, 3], [second.rid, 4]]);
  assert.equal(next.self_rank, 2); assert.equal(f.rank(10, 2).list.length, 0); assert.equal(f.rank(10, 2).self_rank, 2);
  assert.equal(f.call(15006, { type: 26 }).res, 0);
});

test('board includes persisted offline progress but excludes other zones, unopened, and locked players', t => {
  const f = fixture(t), own = f.add(0, 3), offline = f.add(8, 21); f.add(29, 30, 2); f.add(); f.add(20, 30, 1, 184);
  const empty = f.add(0); empty.read<any>('yanshan').opened = 0; empty.markDirty('yanshan'); empty.flush(true);
  for (let i = 0; i < f.players.length; i++) {
    f.players[i] = new Player(f.repo, f.repo.getRole(f.players[i].rid)!);
    f.world.onlineByRid.delete(f.players[i].rid);
  }
  f.session.player = f.players[0]; f.world.onlineByRid.set(f.players[0].rid, f.session);
  const r = f.rank(); assert.equal(r.total, 2); assert.equal(r.list[0].id, offline.rid); assert.equal(r.list[1].id, own.rid);
  assert.equal(r.self_rank, 2); assert.equal(r.list[0].val1, 8); assert.equal(r.list[0].val2, 21);
});

test('rank read never creates, normalizes, advances or saves legacy progress', t => {
  const f = fixture(t), missing = f.add(), legacy = f.add(0, 30);
  const s = legacy.read<any>('yanshan'); s.perfect = 1; s.rounds['0'].starClaimed = [10, 20, 30]; s.rounds['0'].passClaimed = 1;
  delete s.teams; legacy.markDirty('yanshan'); assert.ok(legacy.flush(true));
  const cold = new Player(f.repo, f.repo.getRole(legacy.rid)!); f.players[1] = cold;
  f.world.onlineByRid.delete(cold.rid);
  const before = structuredClone(f.repo.loadModule(legacy.rid, 'yanshan', null));
  assert.equal(ysyjRankOf(missing, data), undefined); assert.equal(missing.dirtyCount, 0);
  for (let n = 0; n < 3; n++) assert.deepEqual(ysyjRankOf(cold, data), { difficulty: 0, stars: 30 });
  assert.equal(cold.dirtyCount, 0); assert.deepEqual(cold.read('yanshan'), before); f.rank();
  assert.deepEqual(f.repo.loadModule(legacy.rid, 'yanshan', null), before); assert.equal(f.invalidations(), 0);
});

test('unranked self gets zero rank and values while current in-memory committed progress refreshes', t => {
  const f = fixture(t); f.add(); const active = f.add(2, 3);
  assert.equal(f.rank().self_rank, 0); assert.equal(f.rank().self_val2, 0);
  const s = getYanshanSave(active); s.rounds['2'].stars['2'] = 3; active.markDirty('yanshan'); active.commitMutation(() => {});
  assert.equal(f.rank().list[0].val2, 6);
});

test('real World flame packets keep legitimate progress visible with unrelated malformed pending heroes', t => {
  const f = fixture(t), own = f.add(0, 3), target = f.add(1, 6);
  target.set('hero', {heroes: [createHero(105010, 10, 40, 10)], next_id: 11, max_num: 100, buy_count: 0});
  target.set('formation', {pos: {1: 10}}); assert.ok(target.flush(true));
  target.set('hero', {heroes: 'damaged', next_id: 11, max_num: 100, buy_count: 0});
  const before = f.state(), packet = f.rank();
  assert.deepEqual(packet.list.map((row: any) => [row.id, row.val1, row.val2]), [[target.rid, 1, 6], [own.rid, 0, 3]]);
  assert.equal(packet.self_rank, 2); assert.equal(packet.self_val2, 3); assert.deepEqual(f.state(), before);
  assert.equal(target.read<any>('hero').heroes, 'damaged');
});

test('real World flame packets read progress and profile without unrelated combat or dungeon modules', t => {
  const f = fixture(t); f.add(0, 3); const target = f.add(1, 6), read = target.read.bind(target), batch = target.readMany.bind(target);
  const forbidden = ['hero', 'dungeon', 'dgn', 'arena', 'hangup', 'rgman'];
  target.read = ((key: string) => {assert.ok(!forbidden.includes(key), key); return read(key);}) as Player['read'];
  target.readMany = keys => {assert.ok(!keys.some(key => forbidden.includes(key))); return batch(keys);};
  const before = f.state(), packet = f.rank();
  assert.equal(packet.list.find((row: any) => row.id === target.rid)?.val2, 6); assert.deepEqual(f.state(), before);
});

test('flame scalar snapshots match the existing reader and keep unopened and level-locked sources local', t => {
  const f = fixture(t); f.add(0, 3); const target = f.add(1, 6), locked = f.add(2, 9, 1, 184), missing = f.add(); f.add(2, 9, 2);
  const expected = f.players.filter(p => p.row.zone_id === 1).map(player => ({rid: player.rid,
    score: player.lev < 185 ? undefined : ysyjRankOf(previewPlayer(player), data)}));
  const read = locked.read.bind(locked); locked.read = ((key: string) => {assert.notEqual(key, 'yanshan'); return read(key);}) as Player['read'];
  const before = f.state(), entries = f.world.rankEntries('yanshan');
  assert.deepEqual(entries.map(e => ({rid: e.player.rid, difficulty: e.difficulty, stars: e.stars})),
    expected.map(({rid, score}) => ({rid, difficulty: score?.difficulty, stars: score?.stars ?? 0})));
  assert.ok(entries.every(e => Object.keys(e).sort().join(',') === 'difficulty,player,stars'));
  assert.equal(missing.peek('yanshan'), undefined); assert.deepEqual(f.state(), before);
  locked.read = read; locked.row.lev = 185;
  assert.equal(f.rank().list.find((row: any) => row.id === locked.rid)?.val2, 9);
  assert.equal(f.world.rankEntries('yanshan').find(e => e.player.rid === target.rid)?.stars, 6);
});

test('flame snapshots isolate captured scalar and nested progress while unmarked online growth is immediate', t => {
  const f = fixture(t); f.add(0, 3); const target = f.add(1, 6);
  const first = f.world.rankEntries('yanshan').find(e => e.player.rid === target.rid)!;
  target.read<any>('yanshan').rounds['1'].stars['3'] = 3; target.row.name = '即时炎山身份';
  const before = f.state(), next = f.world.rankEntries('yanshan').find(e => e.player.rid === target.rid)!;
  assert.equal(first.stars, 6); assert.equal(first.player.read<any>('yanshan').rounds['1'].stars['3'], 0);
  assert.equal(next.stars, 9); assert.equal(next.player.name, '即时炎山身份');
  first.stars = 999; first.player.row.name = '调用者污染'; first.player.read<any>('yanshan').rounds['1'].stars['3'] = 999;
  assert.equal(f.world.rankEntries('yanshan').find(e => e.player.rid === target.rid)?.stars, 9);
  assert.equal(target.read<any>('yanshan').rounds['1'].stars['3'], 3); assert.deepEqual(f.state(), before);
});

test('flame offline snapshots retain the exact thirty-second boundary and reject caller pollution', t => {
  const f = fixture(t); f.add(0, 3); const target = f.add(1, 6); f.world.onlineByRid.delete(target.rid);
  let time = 1800000000000; t.mock.method(Date, 'now', () => time);
  const entry = () => f.world.rankEntries('yanshan').find(e => e.player.rid === target.rid)!;
  const first = entry(); first.stars = 999; first.player.read<any>('yanshan').rounds['1'].stars['3'] = 999;
  const updated = structuredClone(target.read<any>('yanshan')); updated.rounds['1'].stars['3'] = 3;
  f.repo.saveModule(target.rid, 'yanshan', updated); time += 29999;
  assert.equal(entry().stars, 6); assert.equal(entry().player.read<any>('yanshan').rounds['1'].stars['3'], 0);
  time++; assert.equal(entry().stars, 9);
  updated.rounds['1'].stars['4'] = 3; f.repo.saveModule(target.rid, 'yanshan', updated); f.world.invalidateRank();
  const before = f.state(); assert.equal(entry().stars, 12); assert.deepEqual(f.state(), before);
});

test('flame retained progress survives failed background writes and remains exact after successful release to SQL', t => {
  const f = fixture(t); f.add(0, 3); const target = f.add(1, 6); f.world.onlineByRid.delete(target.rid); f.world.retainUnsavedPlayer(target);
  const score = () => f.rank().list.find((row: any) => row.id === target.rid)?.val2;
  assert.equal(score(), 6); target.read<any>('yanshan').rounds['1'].stars['3'] = 3; target.markDirty('yanshan'); assert.equal(score(), 9);
  const save = f.repo.saveModule.bind(f.repo); let unavailable = true;
  f.repo.saveModule = (rid, module, value) => {if (unavailable && rid === target.rid && module === 'yanshan') throw Error('flame save unavailable'); save(rid, module, value);};
  (f.world as any).tick(); assert.equal(score(), 9); assert.equal(f.repo.loadModule<any>(target.rid, 'yanshan', undefined).rounds['1'].stars['3'], 0);
  unavailable = false; (f.world as any).tick(); const before = f.state();
  assert.equal(score(), 9); assert.equal(f.repo.loadModule<any>(target.rid, 'yanshan', undefined).rounds['1'].stars['3'], 3); assert.deepEqual(f.state(), before);
});

test('malformed legacy scores cannot inflate or poison the whole leaderboard', t => {
  const f = fixture(t); f.add(0, 3);
  // Corrupt legacy fixtures bypass the production writer intentionally.
  for (const d of [-1, 0.5, 30, Number.MAX_SAFE_INTEGER]) {
    const p=f.add(0,30),s=p.read<any>('yanshan');s.difficulty=d;
    f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='yanshan'",JSON.stringify(s),p.rid);
  }
  const bad = f.add(1, 0), s = bad.read<any>('yanshan');
  s.rounds['1'].stars = { '1': 900, '2': -3, '3': 2.5, '4': 3, '11': 999 };
  f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='yanshan'",JSON.stringify(s),bad.rid);
  const r = f.rank(); assert.equal(r.total, 2); assert.deepEqual(r.list.map((r: any) => [r.val1, r.val2]), [[1, 3], [0, 3]]);
});

test('successful real clear invalidates rank only after persistence; failed save leaves no score or reward', t => {
  const f = fixture(t), p = f.add(0);
  const ids = [105090, 105100, 105110, 105120, 105060, 105070, 205090, 205100, 205110, 205120, 205060, 205070];
  p.set('hero', { heroes: ids.map((id, i) => createHero(id, i + 1, 220, 9)), next_id: 13, max_num: 200, buy_count: 0 });
  getYanshanSave(p).teams = [48, 49].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) }));
  p.markDirty('yanshan'); assert.ok(p.flush(true));
  const write = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { write(...args); throw Error('partial save'); };
  assert.equal(f.call(11331, { barriers_id: 1 }).res, 0); assert.equal(f.invalidations(), 0);
  assert.equal(f.rank().self_val2, 0); assert.equal(countItem(p, 1000140), 0);
  f.repo.saveModule = write;
  assert.equal(f.call(11331, { barriers_id: 1 }).is_all_win, 1); assert.equal(f.invalidations(), 1);
  assert.ok(f.rank().self_val2 > 0); const cold = new Player(f.repo, f.repo.getRole(p.rid)!);
  assert.equal(ysyjRankOf(cold, data)?.stars, f.rank().self_val2); assert.equal(countItem(cold, 1000140), 600);
});
