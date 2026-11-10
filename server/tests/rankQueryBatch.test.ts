import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {RankModule} from '../src/game/modules/rank.ts';
import {TitleModule} from '../src/game/modules/title.ts';
import {computeFightCapacity} from '../src/game/modules/role.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';
import {recordQuickBattle} from '../src/game/services/quickActivity.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never);
  t.after(() => {world.stop(); db.close();});
  const packets: {who: number; cmd: number; value: any}[] = [];
  const sessions = [0, 1].map(i => {
    const account = repo.findOrCreateAccount({account: 'rank-batch-' + i, zoneId: 1});
    const player = world.createPlayer(repo.createRole({accountId: account.id, zoneId: 1, name: '批读' + i, lev: 200, career: 1, sex: 1, realm: 1, gold: 0}));
    player.set('hero', {heroes: [createHero(105010, 1, 40, 10)], next_id: 2, max_num: 100, buy_count: 0});
    player.set('formation', {pos: {1: 1}}); player.flush(true);
    const session: any = {player, world, isClosed: false, send: (cmd: number, value: unknown) => packets.push({who: i, cmd, value: structuredClone(value)})};
    world.onlineByRid.set(player.rid, session);
    return session;
  });
  const handlers = new Map<number, Function>();
  new RankModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const call = (i = 0, type = 2, page = 1, cmd = 15001, deferReadQueries = true) => handlers.get(cmd)!({world, session: sessions[i], data: {type, page, num: 20}, cmd, deferReadQueries});
  const rank = world.rankEntries.bind(world), projections: unknown[] = [];
  world.rankEntries = ((...args: unknown[]) => {projections.push(args[0]); return Reflect.apply(rank, world, args);}) as World['rankEntries'];
  return {db, repo, world, packets, sessions, projections, handlers, call};
}

test('a concurrent network rank burst shares one synchronous projection per scope with correct own rank', async t => {
  const f = fixture(t);
  const work = [f.call(0), f.call(1), f.call(0, 7), f.call(1, 7), f.call(0, 4), f.call(1, 4)];
  assert.equal(f.packets.length, 0);
  await Promise.all(work);
  assert.deepEqual(f.projections, ['fc', 'arena', 'runningMan']);
  assert.equal(f.packets.length, 6);
  const power = f.packets.filter(p => p.value.type === 2);
  assert.equal(power[0].value.self_rank, 1); assert.equal(power[1].value.self_rank, 2);
  assert.deepEqual(power[0].value.list, power[1].value.list);
  power[0].value.list[0].name = '污染';
  assert.notEqual(power[1].value.list[0].name, '污染');
});

test('queued readers observe changes before their batch and a later batch observes direct unsaved growth immediately', async t => {
  const f = fixture(t), target = f.sessions[1].player;
  const first = f.call(); target.read('hero').heroes[0].lev = 80;
  await first;
  const power = f.packets.at(-1)!.value.list.find((row: any) => row.id === target.rid).val1;
  assert.equal(power, computeFightCapacity(previewPlayer(target), data));
  target.read('hero').heroes[0].lev = 100;
  await f.call();
  const current = f.packets.at(-1)!.value.list.find((row: any) => row.id === target.rid).val1;
  assert.ok(current > power); assert.equal(current, computeFightCapacity(previewPlayer(target), data));
  assert.deepEqual(f.projections, ['fc', 'fc']);
});

test('concurrent campaign requests share one stage-only projection and observe pending progress', async t => {
  const f = fixture(t);
  f.sessions[0].player.set('hangup', {cur_id: 12}); f.sessions[1].player.set('hangup', {cur_id: 30});
  const requests = [f.call(0, 3), f.call(1, 3)]; assert.equal(f.packets.length, 0);
  f.sessions[1].player.read('hangup').cur_id = 40;
  await Promise.all(requests);
  assert.deepEqual(f.projections, ['campaign']);
  assert.equal(f.packets[0].value.self_val1, 12); assert.equal(f.packets[0].value.desc, '12关');
  assert.equal(f.packets[1].value.self_val1, 40); assert.equal(f.packets[1].value.self_rank, 1);
  assert.deepEqual(f.packets[0].value.list, f.packets[1].value.list);
});

test('concurrent flame-path queries share one progress projection and keep exact own difficulty and stars', async t => {
  const f = fixture(t);
  f.sessions[0].player.set('yanshan', {opened: 1, difficulty: 0, rounds: {0: {stars: {1: 3}}}});
  f.sessions[1].player.set('yanshan', {opened: 1, difficulty: 1, rounds: {1: {stars: {1: 3, 2: 3}}}});
  const work = [f.call(0, 26), f.call(1, 26)]; assert.equal(f.packets.length, 0);
  f.sessions[1].player.read('yanshan').rounds[1].stars[3] = 3;
  await Promise.all(work); assert.deepEqual(f.projections, ['yanshan']);
  assert.equal(f.packets[0].value.self_rank, 2); assert.equal(f.packets[0].value.self_val1, 0); assert.equal(f.packets[0].value.self_val2, 3);
  assert.equal(f.packets[1].value.self_rank, 1); assert.equal(f.packets[1].value.self_val1, 1); assert.equal(f.packets[1].value.self_val2, 9);
  assert.deepEqual(f.packets[0].value.list, f.packets[1].value.list);
  f.sessions[1].player.read('yanshan').rounds[1].stars[4] = 3; await f.call(1, 26);
  assert.equal(f.packets.at(-1)!.value.self_val2, 12); assert.deepEqual(f.projections, ['yanshan', 'yanshan']);
});

test('concurrent quick queries share profile rows and read committed participation before each batch', async t => {
  const f = fixture(t); f.world.deps.config.openTime = 0; f.world.now = () => Date.parse('2026-10-23T12:00:00+08:00') / 1000;
  for (const session of f.sessions) session.player.commitMutation(() => recordQuickBattle(f.world, session.player));
  f.packets.length = 0; const work = [f.call(0, 10), f.call(1, 10)]; assert.equal(f.packets.length, 0);
  f.sessions[1].player.commitMutation(() => recordQuickBattle(f.world, f.sessions[1].player)); await Promise.all(work);
  const replies = f.packets.filter(p => p.cmd === 15001); assert.equal(replies.length, 2); assert.deepEqual(f.projections, ['profile']);
  assert.equal(replies[0].value.total, 2); assert.equal(replies[0].value.self_rank, 2); assert.equal(replies[0].value.self_val1, 1);
  assert.equal(replies[1].value.self_rank, 1); assert.equal(replies[1].value.self_val1, 2); assert.deepEqual(replies[0].value.list, replies[1].value.list);
  f.sessions[1].player.commitMutation(() => recordQuickBattle(f.world, f.sessions[1].player)); await f.call(1, 10);
  assert.equal(f.packets.filter(p => p.cmd === 15001).at(-1)!.value.self_val1, 3); assert.deepEqual(f.projections, ['profile', 'profile']);
});

test('batch projections retain failed offline saves without persisting pending modules or creating defaults', async t => {
  const f = fixture(t), target = f.sessions[1].player;
  f.world.onlineByRid.delete(target.rid); target.read('hero').heroes[0].lev = 80;
  target.set('pending-batch', {n: 7}); f.world.retainUnsavedPlayer(target);
  const before = {sql: f.db.all('SELECT * FROM role_module ORDER BY rid,module'), dirty: target.dirtyCount};
  await Promise.all([f.call(), f.call()]);
  assert.equal(f.packets[0].value.list[0].val1, computeFightCapacity(previewPlayer(target), data));
  assert.deepEqual({sql: f.db.all('SELECT * FROM role_module ORDER BY rid,module'), dirty: target.dirtyCount}, before);
  assert.equal(target.peek('arena'), undefined); assert.equal(target.peek('dungeon'), undefined);
});

test('queued requests for closed, switched and superseded sessions cannot respond as the replacement role', async t => {
  const f = fixture(t), original = f.sessions[0].player;
  let request = f.call(); f.sessions[0].isClosed = true; await request;
  assert.equal(f.packets.length, 0); f.sessions[0].isClosed = false;
  request = f.call(); f.sessions[0].player = f.sessions[1].player; await request;
  assert.equal(f.packets.length, 0); f.sessions[0].player = original;
  request = f.call(); f.world.onlineByRid.set(original.rid, {...f.sessions[0]}); await request;
  assert.equal(f.packets.length, 0);
  await f.call(1); assert.equal(f.packets.length, 1);
});

test('one failing recipient rejects its own request and does not suppress other queued readers', async t => {
  const f = fixture(t); f.sessions[0].send = () => {throw Error('recipient send failed');};
  const result = await Promise.allSettled([f.call(), f.call(1)]);
  assert.equal(result[0].status, 'rejected'); assert.equal(result[1].status, 'fulfilled');
  assert.equal(f.packets.length, 1); assert.equal(f.packets[0].who, 1);
});

test('same-player reentry generations cancel an older queued read', async t => {
  const f = fixture(t);
  f.sessions[0].entryGeneration = 1;
  const old = f.call(); f.sessions[0].entryGeneration++;
  await old; assert.equal(f.packets.length, 0);
  await f.call(); assert.equal(f.packets.length, 1);
});

test('separate worlds never share queued projections', async t => {
  const a = fixture(t), b = fixture(t);
  b.sessions[1].player.read('hero').heroes[0].lev = 100;
  await Promise.all([a.call(), b.call()]);
  assert.equal(a.projections.length, 1); assert.equal(b.projections.length, 1);
  assert.ok(b.packets[0].value.list[0].val1 > a.packets[0].value.list[0].val1);
});

test('queue storage is bounded and forced flushes leave subsequent requests complete', async t => {
  const f = fixture(t), work = Array.from({length: 1025}, () => f.call());
  assert.equal(f.packets.length, 1024);
  await Promise.all(work);
  assert.equal(f.packets.length, 1025); assert.equal(f.projections.length, 2);
});

test('query parameters are captured and direct calls retain synchronous behavior', async t => {
  const f = fixture(t), args = {type: 2, page: 1, num: 1};
  const work = f.handlers.get(15001)!({world: f.world, session: f.sessions[0], cmd: 15001, data: args, deferReadQueries: true});
  args.page = 99; await work;
  assert.equal(f.packets[0].value.page, 1); assert.equal(f.packets[0].value.list.length, 1);
  assert.equal(f.call(0, 2, 1, 15001, false), undefined);
  assert.equal(f.packets.length, 2);
});

test('worship writes stay immediate and an already queued read sees the committed marker', async t => {
  const f = fixture(t), request = f.call();
  assert.equal(f.call(0, 2, 1, 15006), undefined);
  assert.equal(f.packets.find(p => p.cmd === 15006)?.value.res, 1);
  await request;
  assert.equal(f.packets.findLast(p => p.cmd === 15001)?.value.is_worship, 1);
});

test('natural title expiry is visible in the next batch without rank invalidation', async t => {
  const f = fixture(t), target = f.sessions[1].player;
  let now = 2_000_000_000; f.world.now = () => now;
  target.set('title', {owned: {3000001: {expire: now + 1, permanent: false}}});
  await f.call();
  const first = f.packets.at(-1)!.value.list.find((row: any) => row.id === target.rid).val1;
  now++;
  await f.call();
  const next = f.packets.at(-1)!.value.list.find((row: any) => row.id === target.rid).val1;
  assert.ok(next < first); assert.equal(next, computeFightCapacity(previewPlayer(target), data));
});

test('concurrent title lists reconcile once and send one durable list per requesting session', async t => {
  const f = fixture(t);
  new TitleModule().register({on: (cmd, handler) => f.handlers.set(cmd, handler)});
  const requests = f.sessions.map(session => f.handlers.get(12211)!({world: f.world, session, cmd: 12211, data: {}, deferReadQueries: true}));
  await Promise.all(requests);
  assert.deepEqual(f.projections, ['titles']);
  for (let i = 0; i < 2; i++) {
    const lists = f.packets.filter(p => p.who === i && p.cmd === 12211);
    assert.equal(lists.length, 1); assert.ok(lists[0].value.arr.some((row: any) => row.id === 3000001));
    assert.ok(f.repo.loadModule<any>(f.sessions[i].player.rid, 'title', null).owned['3000001']);
  }
});

test('title-batch save failure rolls every focused grant back and publishes no successful list', async t => {
  const f = fixture(t), before = f.db.all('SELECT * FROM role_module ORDER BY rid,module');
  new TitleModule().register({on: (cmd, handler) => f.handlers.set(cmd, handler)});
  const save = f.repo.saveModule.bind(f.repo); let writes = 0;
  f.repo.saveModule = (...args) => {save(...args); if (++writes === 2) throw Error('batched title write-after');};
  await Promise.all(f.sessions.map(session => f.handlers.get(12211)!({world: f.world, session, cmd: 12211, data: {}, deferReadQueries: true})));
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'), before);
  assert.equal(f.packets.filter(p => p.cmd === 12211).length, 0);
  f.repo.saveModule = save;
  await f.handlers.get(12211)!({world: f.world, session: f.sessions[0], cmd: 12211, data: {}, deferReadQueries: true});
  assert.equal(f.packets.filter(p => p.cmd === 12211).length, 1);
});

test('concurrent network role entry shares title settlement and cancels an abandoned entry', async t => {
  const f = fixture(t), titles = new TitleModule();
  const enter = (session: any) => titles.onEnter({world: f.world, session, cmd: 10006, data: {}, deferReadQueries: true} as never);
  const abandoned = enter(f.sessions[0]);
  f.sessions[0].entryGeneration = 1;
  await Promise.all([abandoned, ...f.sessions.map(enter)]);
  assert.deepEqual(f.projections, ['titles']);
  for (let i = 0; i < 2; i++) {
    assert.equal(f.packets.filter(p => p.who === i && p.cmd === 12211).length, 1);
    assert.ok(f.repo.loadModule<any>(f.sessions[i].player.rid, 'title', null).owned['3000001']);
  }
});
