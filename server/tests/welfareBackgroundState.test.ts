import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WelfareModule } from '../src/game/modules/welfare.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const START = Date.parse('2026-11-03T12:00:00+08:00') / 1000;
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db);
  let now = START;
  t.mock.method(Date, 'now', () => now * 1000);
  const world = new World({ ...WORLD_DEPS(data), repo } as never);
  world.now = () => now;
  t.after(() => { world.stop(); db.close(); });
  const a = repo.findOrCreateAccount({ account: 'welfare-background', zoneId: 1 });
  const make = (name: string) => new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const p = make('福利后台'), module = new WelfareModule(), packets: any[] = [];
  const session = new Session({ id: 'welfare-background', close() {} } as never,
    { sendFrame(_conn: unknown, cmd: number, payload: any) { packets.push({ cmd, payload: structuredClone(payload) }); } } as never, world);
  session.player = p; session.account = a; session.state = 2;
  world.addSession(session); world.addOnline(session); world.modules = [module];
  const context = () => ({ session, world, cmd: 0, data: {}, reply() {} });
  module.onEnter(context());
  const save = p.read<any>('welfare');
  Object.assign(save, { metadata: { keep: 'background-welfare' }, premiumFunds: { 81: { buyAt: START, term: 0 } }, premiumGot: [1],
    cards: [{ cardId: 103002, expire: START + 30 * 86400, isAward: 1, charge: 128, buyTimes: 1 }],
    funds: { 1: { isReach: 1, isReward: 1 } }, fundPurchased: [51] });
  p.markDirty('welfare'); assert.equal(p.flush(true), true); packets.length = 0;
  const sql = () => db.all('SELECT * FROM role_module ORDER BY rid,module');
  const corrupt = (raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'welfare');
  const original = structuredClone(save);
  return { db, repo, p, world, session, module, packets, context, original, sql, corrupt, make,
    restore: () => corrupt(JSON.stringify(original)), advance: (seconds: number) => { now += seconds; } };
}

const broken = ['{broken', 'null', '[]', JSON.stringify({ cards: 'invalid' }), JSON.stringify({ premiumFunds: { 81: { buyAt: -1, term: 0 } } })];
for (const raw of broken) for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) {
  test('welfare background ' + mode + ' preserves malformed SQL ' + raw, t => {
    const f = fixture(t);
    f.p.read<any>('welfare').accDays = 4; f.p.markDirty('welfare'); f.p.set('unrelated', { pending: 7 });
    f.corrupt(raw);
    const before = f.sql(), pending = structuredClone(f.p.read('welfare')), dirty = f.p.dirtyCount;
    if (mode === 'flush') assert.equal(f.p.flush(true), false);
    if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
    if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => { f.p.updateRole({ gold: 91 }); f.p.set('unrelated', { pending: 8 }); }));
    if (mode === 'batch') {
      const peer = f.make('批量对象');
      assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: peer, modules: { untouched: { value: 9 } } }, { player: f.p, modules: {}, includePending: true }]));
      assert.equal(f.repo.loadModule(peer.rid, 'untouched', undefined), undefined);
    }
    if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'welfare', pending));
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('welfare'), pending);
    assert.equal(f.p.row.gold, 0); assert.equal(f.repo.getRole(f.p.rid)!.gold, 0);
    if (mode !== 'saveAll') assert.equal(f.p.dirtyCount, dirty);
    assert.deepEqual(f.packets, []);
    f.restore(); assert.equal(f.p.flush(true), true);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'welfare', undefined), pending);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
  });
}

for (const bad of [null, [], { cards: 'invalid' }, { premiumGot: 'invalid' }, { funds: { 1: { isReach: 1, isReward: 7 } } }]) {
  test('welfare background refuses malformed pending ' + JSON.stringify(bad), t => {
    const f = fixture(t); f.p.set('welfare', bad); f.p.set('unrelated', { pending: 7 });
    const before = f.sql(); assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before);
    assert.deepEqual(f.p.read('welfare'), bad); assert.ok(f.p.dirtyCount > 0);
  });
}

test('owning disconnect retains welfare pending until SQL repair and retry', t => {
  const f = fixture(t); f.p.read<any>('welfare').accDays = 7; f.p.markDirty('welfare'); f.p.set('unrelated', { pending: 9 });
  f.corrupt('null'); const before = f.sql(); f.session.cleanup();
  assert.equal(f.session.player, null); assert.deepEqual(f.sql(), before);
  assert.equal(f.world.createPlayer(f.repo.getRole(f.p.rid)!), f.p);
  assert.equal(f.p.read<any>('welfare').accDays, 7);
  f.restore(); assert.equal(f.p.flush(true), true);
  const cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  assert.equal(cold.read<any>('welfare').accDays, 7);
  assert.deepEqual(cold.read<any>('welfare').premiumGot, [1]);
  assert.deepEqual(cold.read<any>('welfare').metadata, { keep: 'background-welfare' });
});

test('guard also protects detached cold player without welfare login hook', t => {
  const f = fixture(t), cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  cold.read('welfare'); cold.set('unrelated', { pending: 1 }); f.corrupt('[]');
  const before = f.sql(); assert.equal(cold.saveAll(), false); assert.deepEqual(f.sql(), before);
});

test('valid legacy welfare fields and metadata remain writable', t => {
  const f = fixture(t);
  f.p.set('welfare', { cards: [], metadata: { keep: 'legacy' } });
  assert.equal(f.p.flush(true), true);
  f.module.onEnter(f.context());
  const save = f.repo.loadModule<any>(f.p.rid, 'welfare', null);
  assert.deepEqual(save.metadata, { keep: 'legacy' }); assert.equal(save.dailyKey, '2026-11-03');
  assert.ok(Array.isArray(save.premiumGot));
});

test('real world tick preserves corrupt welfare and retries pending after repair', t => {
  const f = fixture(t); f.p.read<any>('welfare').accDays = 6; f.p.markDirty('welfare'); f.p.set('unrelated', { pending: 5 });
  f.corrupt('{broken'); f.advance(35);
  const before = f.db.get('SELECT data FROM role_module WHERE rid=? AND module=?', f.p.rid, 'welfare');
  assert.doesNotThrow(() => (f.world as any).tick());
  assert.deepEqual(f.db.get('SELECT data FROM role_module WHERE rid=? AND module=?', f.p.rid, 'welfare'), before);
  assert.equal(f.repo.loadModule(f.p.rid, 'unrelated', undefined), undefined);
  assert.equal(f.p.read<any>('welfare').accDays, 6);
  f.restore(); f.advance(35); (f.world as any).tick();
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'welfare', null).accDays, 6);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 5 });
});

test('partial SQL failure retains all welfare and economic work for exact retry', t => {
  const f = fixture(t); f.p.read<any>('welfare').premiumGot.push(2); f.p.markDirty('welfare'); f.p.set('unrelated', { pending: 8 });
  const before = f.sql(), pending = structuredClone(f.p.read('welfare')), save = f.repo.saveModule.bind(f.repo);
  let writes = 0;
  f.repo.saveModule = (...args) => { save(...args); if (++writes === 2) throw Error('partial welfare write'); };
  assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('welfare'), pending);
  f.repo.saveModule = save; assert.equal(f.p.flush(true), true);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'welfare', undefined), pending);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 8 });
});

test('actual takeover and role switch preserve malformed welfare until repair', async t => {
  const f = fixture(t), other = f.make('另一角色'), handlers = new Map<number, Function>();
  new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const candidate = new Session({ id: 'candidate', close() {} } as never,
    { sendFrame(_conn: unknown, cmd: number, payload: any) { f.packets.push({ cmd, payload: structuredClone(payload) }); } } as never, f.world);
  candidate.account = f.session.account; candidate.state = 1; f.world.addSession(candidate);
  const call = (session: Session, rid: number) => handlers.get(10006)!({ session, world: f.world, cmd: 10006, data: { rid }, reply: (cmd: number, payload: any) => session.send(cmd, payload) });
  f.corrupt('null'); const before = f.sql();
  await call(candidate, f.p.rid); assert.equal(candidate.player, null); assert.equal(f.world.getOnline(f.p.rid), f.session);
  await call(f.session, other.rid); assert.equal(f.session.player, f.p); assert.deepEqual(f.sql(), before);
  assert.ok(f.packets.filter(packet => packet.cmd === 10006).every(packet => packet.payload.code === 0));
  f.restore(); await call(candidate, f.p.rid);
  assert.equal(candidate.player?.rid, f.p.rid); assert.equal(f.session.player, null);
  assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'welfare', null).premiumGot, [1]);
});
