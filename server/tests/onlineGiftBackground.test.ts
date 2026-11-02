import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { GameData } from '../src/data/configLoader.ts';
import { OlGiftModule, settleOnlineGift } from '../src/game/modules/olgift.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config'), START = 1793592000;
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db);
  let now = START;
  t.mock.method(Date, 'now', () => now * 1000);
  const world = new World({ ...WORLD_DEPS(data), repo } as never);
  Object.assign(world.deps.config, { allowClientVers: [], clientVersion: 'test', zoneId: 1, worldLevel: 1, idleTimeoutMs: 0 });
  world.now = () => now;
  t.after(() => { world.stop(); db.close(); });
  const account = repo.findOrCreateAccount({ account: 'online-background-test', zoneId: 1 });
  const make = (name: string) => new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name, lev: 1, career: 0, sex: 1, realm: 1, gold: 0 }));
  const p = make('在线计时'), packets: { cmd: number; payload: any }[] = [];
  const connect = (player: Player | null, id: string) => {
    const session = new Session({ id, close() {} } as never, { sendFrame(_conn: unknown, cmd: number, payload: any) { packets.push({ cmd, payload: structuredClone(payload) }); } } as never, world);
    session.player = player; session.account = account; session.state = player ? 2 : 1;
    world.addSession(session); if (player) world.addOnline(session);
    return session;
  };
  const session = connect(p, 'online'), module = new OlGiftModule(), handlers = new Map<number, Function>();
  module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  world.modules = [module];
  const context = (s = session, cmd = 0, args = {}) => ({ session: s, world, cmd, data: args, reply: (c: number, payload: any) => s.send(c, payload) });
  module.onEnter(context());
  p.read<any>('olGift').metadata = { keep: 'online' }; p.markDirty('olGift'); p.flush(true);
  packets.length = 0;
  const sql = () => db.all('SELECT * FROM role_module ORDER BY rid,module');
  const corrupt = (raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'olGift');
  const restore = (value: unknown) => corrupt(JSON.stringify(value));
  return { db, repo, p, world, session, module, packets, handlers, context, make, connect, sql, corrupt, restore,
    advance: (seconds: number) => { now += seconds; }, now: () => now,
    call(cmd: number, args = {}, s = session) { packets.length = 0; return handlers.get(cmd)!(context(s, cmd, args)); },
  };
}

for (const raw of ['{broken', 'null', '[]']) for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) {
  test(`online ${mode} preserves corrupt SQL ${raw} even with valid pending cache`, t => {
    const f = fixture(t);
    f.advance(35); settleOnlineGift(f.p, f.now());
    f.p.set('unrelated', { pending: 7 });
    f.corrupt(raw);
    const before = f.sql(), pending = structuredClone(f.p.read('olGift')), dirty = f.p.dirtyCount;
    if (mode === 'flush') assert.equal(f.p.flush(true), false);
    if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
    if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => { f.p.updateRole({ gold: 91 }); f.p.set('unrelated', { pending: 8 }); }));
    if (mode === 'batch') {
      const peer = f.make('批量对象');
      assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: peer, modules: { untouched: { value: 9 } } }, { player: f.p, modules: {}, includePending: true }]));
      assert.equal(f.repo.loadModule(peer.rid, 'untouched', undefined), undefined);
    }
    if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'olGift', pending));
    assert.deepEqual(f.sql(), before);
    assert.deepEqual(f.p.read('olGift'), pending);
    assert.equal(f.p.row.gold, 0); assert.equal(f.repo.getRole(f.p.rid)!.gold, 0);
    if (mode !== 'saveAll') assert.equal(f.p.dirtyCount, dirty);
    assert.deepEqual(f.packets, []);
    f.restore({ loginTime: START, lastTick: START, onlineTime: 0, claimed: [], version: 2, metadata: { keep: 'online' } });
    assert.equal(f.p.flush(true), true);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'olGift', undefined), pending);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
  });
}

for (const bad of [null, [], { loginTime: START, lastTick: START, onlineTime: -1, claimed: [], version: 2 },
  { loginTime: START, lastTick: START, onlineTime: 0, claimed: [100001, 100001], version: 2 },
  { loginTime: START, lastTick: START, onlineTime: 0, claimed: [999999], version: 2 }]) {
  test(`online malformed pending ${JSON.stringify(bad)} cannot be saved or crash a world tick`, t => {
    const f = fixture(t); f.p.set('olGift', bad); f.advance(35);
    const before = f.sql();
    assert.doesNotThrow(() => (f.world as any).tick());
    assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql().filter((r: any) => r.module === 'olGift'), before.filter((r: any) => r.module === 'olGift'));
    assert.deepEqual(f.p.read('olGift'), bad);
  });
}

for (const raw of ['{broken', 'null', '[]']) test(`real owning disconnect retains failed pending against ${raw}, repair and reentry never count offline days`, t => {
  const f = fixture(t), original = structuredClone(f.p.read('olGift'));
  f.advance(37); f.corrupt(raw); f.session.cleanup();
  assert.equal(f.session.player, null); assert.equal(f.world.isOnline(f.p.rid), false);
  assert.equal(f.world.createPlayer(f.repo.getRole(f.p.rid)!), f.p);
  assert.equal(f.p.read<any>('olGift').onlineTime, 37);
  assert.equal(f.db.get<any>('SELECT data FROM role_module WHERE rid=? AND module=?', f.p.rid, 'olGift').data, raw);
  f.advance(7 * 86400); f.restore(original);
  const reentry = f.connect(f.world.createPlayer(f.repo.getRole(f.p.rid)!), 'reentry');
  f.module.onEnter(f.context(reentry));
  assert.equal(f.p.read<any>('olGift').onlineTime, 37);
  f.advance(3); settleOnlineGift(f.p, f.now()); assert.equal(f.p.flush(true), true);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'olGift', {}).onlineTime, 40);
  assert.deepEqual(f.p.read<any>('olGift').metadata, { keep: 'online' });
});

test('even invalid pending time clears the disconnect anchor before a retained player is repaired and reentered', t => {
  const f = fixture(t), original = structuredClone(f.p.read('olGift'));
  f.p.set('olGift', null); f.advance(37); f.session.cleanup();
  f.advance(7 * 86400); f.p.set('olGift', original);
  const reentry = f.connect(f.world.createPlayer(f.repo.getRole(f.p.rid)!), 'repaired');
  f.module.onEnter(f.context(reentry));
  assert.equal(f.p.read<any>('olGift').onlineTime, 0);
  f.advance(3); settleOnlineGift(f.p, f.now()); assert.equal(f.p.read<any>('olGift').onlineTime, 3);
});

test('real takeover and role switch refuse bad online SQL, then retry with the exact connected seconds', async t => {
  const f = fixture(t), original = structuredClone(f.p.read('olGift')), other = f.make('另一角色');
  f.advance(37); f.corrupt('{broken');
  const next = f.connect(null, 'takeover');
  await f.call(10006, { rid: f.p.rid }, next);
  assert.equal(next.player, null); assert.equal(f.world.getOnline(f.p.rid), f.session);
  await f.call(10006, { rid: other.rid });
  assert.equal(f.session.player, f.p); assert.equal(f.world.getOnline(f.p.rid), f.session);
  f.restore(original); f.advance(3);
  await f.call(10006, { rid: f.p.rid }, next);
  assert.equal(next.player?.rid, f.p.rid); assert.equal(f.session.player, null);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'olGift', {}).onlineTime, 40);
});

test('partial background SQL failure keeps connected seconds and pending work for a durable exact retry', t => {
  const f = fixture(t); f.advance(35); settleOnlineGift(f.p, f.now()); f.p.set('unrelated', { keep: 8 });
  const before = f.sql(), pending = structuredClone(f.p.read('olGift')), save = f.repo.saveModule.bind(f.repo);
  let writes = 0;
  f.repo.saveModule = (...args) => { save(...args); if (++writes === 2) throw Error('partial background write'); };
  assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('olGift'), pending);
  f.repo.saveModule = save; f.advance(5); settleOnlineGift(f.p, f.now()); assert.equal(f.p.flush(true), true);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'olGift', {}).onlineTime, 40);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { keep: 8 });
});

test('a guarded repository also protects a detached cold player without its own login hooks', t => {
  const f = fixture(t), cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  cold.read('olGift'); cold.set('unrelated', { pending: 1 }); f.corrupt('null');
  const before = f.sql(); assert.equal(cold.saveAll(), false); assert.deepEqual(f.sql(), before);
});

for (const bad of [
  { loginTime: START, lastTick: START, onlineTime: -1, claimed: [], version: 2 },
  { loginTime: START, lastTick: START, onlineTime: 0, claimed: [100001, 100001], version: 2 },
  { loginTime: START, lastTick: START, onlineTime: 0, claimed: [999999], version: 2 },
  { loginTime: START, lastTick: START, onlineTime: 0, claimed: 'invalid', version: 2 },
]) test(`bad online SQL fields ${JSON.stringify(bad)} remain protected behind a healthy cache`, t => {
  const f = fixture(t); f.advance(35); settleOnlineGift(f.p, f.now()); f.restore(bad);
  const before = f.sql(); assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before);
});

test('valid legacy records with missing timestamps migrate durably without adding offline seconds', t => {
  const f = fixture(t);
  const legacy = { onlineTime: 37, claimed: [1, 1, 100001], metadata: { keep: 'legacy' } };
  f.restore(legacy); const cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  f.advance(7 * 86400); const session = f.connect(cold, 'legacy'); f.module.onEnter(f.context(session));
  assert.deepEqual(f.repo.loadModule(cold.rid, 'olGift', undefined), {
    ...legacy, loginTime: f.now(), lastTick: f.now(), claimed: [100001], legacyClaimed: [1], version: 2,
  });
});

test('offline save retries preserve disconnected seconds and cold reentry resumes from the persisted value', t => {
  const f = fixture(t), original = structuredClone(f.p.read('olGift'));
  f.advance(37); f.corrupt('null'); f.session.cleanup();
  f.advance(7 * 86400); f.restore(original); (f.world as any).tick();
  const cold = f.world.createPlayer(f.repo.getRole(f.p.rid)!);
  assert.notEqual(cold, f.p); assert.equal(cold.read<any>('olGift').onlineTime, 37);
  const session = f.connect(cold, 'cold-after-retry'); f.module.onEnter(f.context(session));
  f.advance(3); settleOnlineGift(cold, f.now()); assert.equal(cold.flush(true), true);
  assert.equal(f.repo.loadModule<any>(cold.rid, 'olGift', {}).onlineTime, 40);
});

test('invalid clock does not change online time, and disconnect still removes its live anchor', t => {
  const f = fixture(t), before = structuredClone(f.p.read('olGift'));
  assert.equal(settleOnlineGift(f.p, NaN, true), false); assert.deepEqual(f.p.read('olGift'), before);
  f.advance(7 * 86400); f.module.onEnter(f.context()); assert.equal(f.p.read<any>('olGift').onlineTime, 0);
});

test('one malformed player cannot prevent the next connected player from settling and saving', t => {
  const f = fixture(t), peer = f.make('正常计时'), session = f.connect(peer, 'peer');
  f.module.onEnter(f.context(session)); f.p.set('olGift', null); f.advance(35);
  assert.doesNotThrow(() => (f.world as any).tick());
  assert.equal(f.repo.loadModule<any>(peer.rid, 'olGift', {}).onlineTime, 35);
  assert.equal(f.p.read('olGift'), null);
});
