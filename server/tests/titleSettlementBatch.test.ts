import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Session, SessionState} from '../src/game/session.ts';
import {GameData} from '../src/data/configLoader.ts';
import {TitleModule, getTitleSave} from '../src/game/modules/title.ts';
import {getLookSave} from '../src/game/modules/look.ts';
import {getDungeonSave} from '../src/game/services/dungeonState.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {settleRankTitles} from '../src/game/services/rankTitles.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config');
const turn = () => new Promise(resolve => setTimeout(resolve, 20));
async function fixture(t: TestContext, count = 2) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never), title = new TitleModule();
  world.modules = [title]; world.now = () => 2_000_000_000;
  t.after(() => {world.stop(); db.close();});
  const packets: {who: number; cmd: number; value: any}[] = [], handlers = new Map<number, Function>();
  let beforeSend: ((cmd: number, who: number) => void) | undefined;
  title.register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const players = Array.from({length: count}, (_, i) => {
    const account = repo.findOrCreateAccount({account: 'title-shared-' + i, zoneId: 1});
    const p = world.createPlayer(repo.createRole({accountId: account.id, zoneId: 1, name: '称号合批' + i, lev: 200, career: 1, sex: 1, realm: 1, gold: 0}));
    p.set('hero', {heroes: [createHero(105010, 1, 40, 6)], next_id: 2, max_num: 100, buy_count: 0});
    p.set('formation', {pos: {1: 1}}); getLookSave(p);
    const dungeon = getDungeonSave(p, world.now()); if (i === 0) dungeon.his[1010001] = {dungeon_id: 1010001, count: 1, first_time: 1, is_pass_award: 1};
    p.markDirty('dungeon'); assert.ok(p.flush(true)); return p;
  });
  const sessions = players.map((p, i) => {
    const s = new Session({id: 'title-shared-' + i, close() {}} as never, {sendFrame(_c: unknown, cmd: number, value: unknown) {
      beforeSend?.(cmd, i); packets.push({who: i, cmd, value: structuredClone(value)});
    }} as never, world);
    s.player = p; s.state = SessionState.inGame; world.addSession(s); world.addOnline(s); return s;
  });
  for (let i = 0; i < 3; i++) {assert.ok(settleRankTitles(world, players)); await turn();}
  const state = () => structuredClone({roles: db.all('SELECT * FROM role ORDER BY rid'), modules: db.all('SELECT * FROM role_module ORDER BY rid,module'),
    pending: players.map(p => ({dirty: p.dirtyCount, title: p.peek('title'), look: p.peek('look')}))});
  const stable = state(); assert.ok(settleRankTitles(world, players)); await turn(); assert.deepEqual(state(), stable);
  const original = world.rankEntries.bind(world), scopes: unknown[] = [];
  world.rankEntries = ((...args: unknown[]) => {scopes.push(args[0]); return Reflect.apply(original, world, args);}) as World['rankEntries'];
  const context = (i: number) => ({world, session: sessions[i], cmd: 10006, data: {}, deferReadQueries: true});
  const enter = (i = 0) => title.onEnter(context(i) as never);
  const list = (i = 0) => handlers.get(12211)!({...context(i), cmd: 12211});
  const clear = () => {packets.length = 0; scopes.length = 0;}; clear();
  return {db, repo, world, title, players, sessions, packets, scopes, state, enter, list, clear, beforeSend: (fn: typeof beforeSend) => {beforeSend = fn;}};
}

for (const queriesFirst of [false, true]) test(`stable world invalidation and network title entry share one projection, queries first=${queriesFirst}`, async t => {
  const f = await fixture(t), before = f.state();
  const work: (void | Promise<void>)[] = [];
  if (queriesFirst) work.push(f.enter(0), f.enter(1));
  f.world.invalidateRank();
  if (!queriesFirst) work.push(f.enter(0), f.enter(1));
  await Promise.all(work); await turn();
  assert.deepEqual(f.scopes, ['titles']); assert.deepEqual(f.state(), before);
  for (let i = 0; i < 2; i++) assert.equal(f.packets.filter(p => p.who === i && p.cmd === 12211).length, 1);
});

test('one invalidation burst without queries still reconciles once and does not publish unchanged title lists', async t => {
  const f = await fixture(t), before = f.state(); for (let i = 0; i < 10; i++) f.world.invalidateRank(); await turn();
  assert.deepEqual(f.scopes, ['titles']); assert.deepEqual(f.state(), before); assert.equal(f.packets.filter(p => p.cmd === 12211).length, 0);
});

test('world-focused renewal includes nonrequesting online roles and excludes offline roles', async t => {
  const f = await fixture(t, 4), expired = f.world.now() - 1;
  for (const i of [2, 3]) {getTitleSave(f.players[i]).owned['3000001'].expire = expired; f.players[i].markDirty('title'); assert.ok(f.players[i].flush(true));}
  f.world.onlineByRid.delete(f.players[3].rid); f.world.invalidateRank(); await f.list(0); await turn();
  assert.equal(f.repo.loadModule<any>(f.players[2].rid, 'title', undefined).owned['3000001'].expire, f.world.now() + 86399);
  assert.equal(f.repo.loadModule<any>(f.players[3].rid, 'title', undefined).owned['3000001'].expire, expired);
  assert.equal(f.packets.filter(p => p.who === 0 && p.cmd === 12211).length, 1);
});

test('a combined unique transfer is durable before replies and retains the required post-grant projection', async t => {
  const f = await fixture(t), [old, next] = f.players;
  getLookSave(old).cur.title = 3000003; old.markDirty('look'); assert.ok(old.flush(true));
  getDungeonSave(next).his[1010002] = {dungeon_id: 1010002, count: 1, first_time: 1, is_pass_award: 1}; next.markDirty('dungeon');
  f.beforeSend(cmd => {if (cmd === 12211) {
    assert.equal(f.repo.loadModule<any>(old.rid, 'title', undefined).owned['3000003'], undefined);
    assert.ok(f.repo.loadModule<any>(next.rid, 'title', undefined).owned['3000003']);
    assert.equal(f.repo.loadModule<any>(next.rid, 'dungeon', undefined).his[1010002].count, 1);
  }});
  f.world.invalidateRank(); await Promise.all([f.enter(0), f.list(1)]); await turn();
  assert.equal(getLookSave(old).cur.title, 0); assert.ok(f.scopes.filter(scope => scope === 'titles').length >= 2, 'grant invalidation still requires a fresh later qualification');
  for (let i = 0; i < 2; i++) assert.equal(f.packets.filter(p => p.who === i && p.cmd === 12211).length, 1);
});

test('combined title writes roll back every focused grant on failure and retry with exact single replies', async t => {
  const f = await fixture(t); for (const p of f.players) {
    getTitleSave(p).owned['3000001'].expire = f.world.now() - 1; p.markDirty('title'); assert.ok(p.flush(true)); p.set('pending-title-batch', {rid: p.rid});
  }
  const before = f.state(), save = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => {save(...args); if (args[0] === f.players[1].rid && args[1] === 'title') throw Error('combined write-after failure');};
  try {f.world.invalidateRank(); await Promise.all([f.list(0), f.list(1)]); await turn(); assert.deepEqual(f.state(), before); assert.equal(f.packets.length, 0);}
  finally {f.repo.saveModule = save;}
  f.clear(); f.world.invalidateRank(); await Promise.all([f.list(0), f.list(1)]); await turn();
  for (let i = 0; i < 2; i++) {
    assert.equal(f.packets.filter(p => p.who === i && p.cmd === 12211).length, 1);
    assert.deepEqual(f.repo.loadModule(f.players[i].rid, 'pending-title-batch', undefined), {rid: f.players[i].rid});
  }
});

test('a nonrequesting renewal failure does not suppress a healthy title query or save the failing role', async t => {
  const f = await fixture(t, 3); for (const i of [0, 2]) {
    getTitleSave(f.players[i]).owned['3000001'].expire = f.world.now() - 1; f.players[i].markDirty('title'); assert.ok(f.players[i].flush(true));
  }
  f.players[2].set('nonrequester-pending', {n: 3});
  const third = f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', f.players[2].rid), dirty = f.players[2].dirtyCount;
  const save = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => {save(...args); if (args[0] === f.players[2].rid && args[1] === 'title') throw Error('nonrequester write-after failure');};
  try {
    f.world.invalidateRank(); await f.list(0); await turn();
    assert.equal(f.packets.filter(p => p.who === 0 && p.cmd === 12211).length, 1);
    assert.equal(f.repo.loadModule<any>(f.players[0].rid, 'title', undefined).owned['3000001'].expire, f.world.now() + 86399);
    assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module', f.players[2].rid), third); assert.equal(f.players[2].dirtyCount, dirty);
  } finally {f.repo.saveModule = save;}
  f.clear(); f.world.invalidateRank(); await f.list(0); await turn();
  assert.deepEqual(f.repo.loadModule(f.players[2].rid, 'nonrequester-pending', undefined), {n: 3});
  assert.equal(f.packets.filter(p => p.who === 0 && p.cmd === 12211).length, 1);
});

test('a newer entry generation cancels an old query without cancelling world-wide reconciliation', async t => {
  const f = await fixture(t), before = f.state(); f.world.invalidateRank(); const old = f.enter(0); f.sessions[0].entryGeneration++;
  await Promise.all([old, f.enter(1)]); await turn();
  assert.equal(f.packets.filter(p => p.who === 0 && p.cmd === 12211).length, 0);
  assert.equal(f.packets.filter(p => p.who === 1 && p.cmd === 12211).length, 1); assert.deepEqual(f.state(), before);
});

test('stopping a world cancels queued system and title-list work without later projections or writes', async t => {
  const f = await fixture(t); f.world.invalidateRank(); const work = f.list(0); assert.ok(f.world.stop()); const stopped = f.state();
  await work; await turn(); assert.deepEqual(f.scopes, []); assert.deepEqual(f.state(), stopped); assert.equal(f.packets.length, 0);
});

test('independent worlds never share global or querying focus', async t => {
  const a = await fixture(t), b = await fixture(t); const beforeA = a.state(), beforeB = b.state();
  a.world.invalidateRank(); b.world.invalidateRank(); await Promise.all([a.enter(), b.enter()]); await turn();
  assert.deepEqual(a.scopes, ['titles']); assert.deepEqual(b.scopes, ['titles']); assert.deepEqual(a.state(), beforeA); assert.deepEqual(b.state(), beforeB);
});

test('forced title batches stay bounded and leave the next queued reader complete', async t => {
  const f = await fixture(t), before = f.state(); f.world.invalidateRank();
  const work = Array.from({length: 1025}, () => f.list(0));
  assert.equal(f.packets.filter(p => p.cmd === 12211).length, 1024);
  await Promise.all(work); await turn();
  assert.equal(f.packets.filter(p => p.cmd === 12211).length, 1025); assert.deepEqual(f.scopes, ['titles', 'titles']); assert.deepEqual(f.state(), before);
});

test('an offline-only world still transfers unique ownership after invalidation without any query', async t => {
  const f = await fixture(t); for (const session of f.sessions) session.cleanup(); await turn(); f.clear();
  const save = f.repo.loadModule<any>(f.players[1].rid, 'dungeon', undefined);
  save.his[1010002] = {dungeon_id: 1010002, count: 1, first_time: 1, is_pass_award: 1}; f.repo.saveModule(f.players[1].rid, 'dungeon', save);
  f.world.invalidateRank(); await turn();
  // A busy first settlement may outlast turn()'s 20ms timer. Its newly
  // scheduled post-grant timer then runs after that already-due timer.
  const deadline = Date.now() + 5000;
  while (f.scopes.length < 2) {
    assert.ok(Date.now() < deadline, 'post-grant settlement must run without a query');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(f.repo.loadModule<any>(f.players[0].rid, 'title', undefined).owned['3000003'], undefined);
  assert.ok(f.repo.loadModule<any>(f.players[1].rid, 'title', undefined).owned['3000003']);
  assert.equal(f.packets.length, 0); assert.deepEqual(f.scopes, ['titles', 'titles']);
});
