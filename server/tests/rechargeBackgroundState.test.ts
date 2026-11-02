import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RechargeModule } from '../src/game/modules/recharge.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { bumpVipTask } from '../src/game/services/rechargeState.ts';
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
  const a = repo.findOrCreateAccount({ account: 'recharge-background', zoneId: 1 });
  const make = (name: string) => new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const p = make('充值后台'), module = new RechargeModule(), packets: any[] = [];
  const session = new Session({ id: 'recharge-background', close() {} } as never,
    { sendFrame(_conn: unknown, cmd: number, payload: any) { packets.push({ cmd, payload: structuredClone(payload) }); } } as never, world);
  session.player = p; session.account = a; session.state = 2;
  world.addSession(session); world.addOnline(session); world.modules = [module];
  const context = () => ({ session, world, cmd: 0, data: {}, reply() {} });
  module.onEnter(context());
  const save = p.read<any>('recharge');
  Object.assign(save, { metadata: { keep: 'background-recharge' }, reward_his: [1], privilege: { 71: START + 86400 }, privilege_bought: { 71: 1 }, task_taken: [1], vip_cum: { recruitFamous: 3 } });
  p.markDirty('recharge'); assert.equal(p.flush(true), true); packets.length = 0;
  const sql = () => db.all('SELECT * FROM role_module ORDER BY rid,module');
  const corrupt = (raw: string) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'recharge');
  const original = structuredClone(save);
  return { db, repo, p, world, session, module, packets, context, original, sql, corrupt, make,
    restore: () => corrupt(JSON.stringify(original)), advance: (seconds: number) => { now += seconds; } };
}

const broken = ['{broken', 'null', '[]', JSON.stringify({ task_taken: 'invalid' }), JSON.stringify({ vip_cum: { recruitFamous: -1 } })];
for (const raw of broken) for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) {
  test('recharge background ' + mode + ' preserves malformed SQL ' + raw, t => {
    const f = fixture(t);
    f.p.read<any>('recharge').vip_cum.recruitFamous = 4; f.p.markDirty('recharge'); f.p.set('unrelated', { pending: 7 });
    f.corrupt(raw);
    const before = f.sql(), pending = structuredClone(f.p.read('recharge')), dirty = f.p.dirtyCount;
    if (mode === 'flush') assert.equal(f.p.flush(true), false);
    if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
    if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => { f.p.updateRole({ gold: 91 }); f.p.set('unrelated', { pending: 8 }); }));
    if (mode === 'batch') {
      const peer = f.make('批量对象');
      assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: peer, modules: { untouched: { value: 9 } } }, { player: f.p, modules: {}, includePending: true }]));
      assert.equal(f.repo.loadModule(peer.rid, 'untouched', undefined), undefined);
    }
    if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'recharge', pending));
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('recharge'), pending);
    assert.equal(f.p.row.gold, 0); assert.equal(f.repo.getRole(f.p.rid)!.gold, 0);
    if (mode !== 'saveAll') assert.equal(f.p.dirtyCount, dirty);
    assert.deepEqual(f.packets, []);
    f.restore(); assert.equal(f.p.flush(true), true);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'recharge', undefined), pending);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
  });
}

for (const bad of [null, [], { task_taken: 'invalid' }, { privilege_bought: { 71: -1 } }, { total_yuan: -1 }]) {
  test('recharge background refuses malformed pending ' + JSON.stringify(bad), t => {
    const f = fixture(t); f.p.set('recharge', bad); f.p.set('unrelated', { pending: 7 });
    const before = f.sql(); assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before);
    assert.deepEqual(f.p.read('recharge'), bad); assert.ok(f.p.dirtyCount > 0);
  });
}

test('owning disconnect retains recharge pending until SQL repair and retry', t => {
  const f = fixture(t); f.p.read<any>('recharge').vip_cum.recruitFamous = 7; f.p.markDirty('recharge'); f.p.set('unrelated', { pending: 9 });
  f.corrupt('null'); const before = f.sql(); f.session.cleanup();
  assert.equal(f.session.player, null); assert.deepEqual(f.sql(), before);
  assert.equal(f.world.createPlayer(f.repo.getRole(f.p.rid)!), f.p);
  assert.equal(f.p.read<any>('recharge').vip_cum.recruitFamous, 7);
  f.restore(); assert.equal(f.p.flush(true), true);
  const cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  assert.equal(cold.read<any>('recharge').vip_cum.recruitFamous, 7);
  assert.deepEqual(cold.read<any>('recharge').reward_his, [1]);
  assert.deepEqual(cold.read<any>('recharge').metadata, { keep: 'background-recharge' });
});

test('guard also protects detached cold player without recharge login hook', t => {
  const f = fixture(t), cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  cold.read('recharge'); cold.set('unrelated', { pending: 1 }); f.corrupt('[]');
  const before = f.sql(); assert.equal(cold.saveAll(), false); assert.deepEqual(f.sql(), before);
});

test('valid legacy recharge fields and metadata remain writable', t => {
  const f = fixture(t);
  f.p.set('recharge', { total_yuan: 0, reward_his: [], is_reward_dfc: 0, six_time: 0, hundred_time: 0,
    gift_bought: [], privilege: {}, task_taken: [], vip_gift_bought: [], metadata: { keep: 'legacy' } });
  assert.equal(f.p.flush(true), true);
  f.module.onEnter(f.context());
  const save = f.repo.loadModule<any>(f.p.rid, 'recharge', null);
  assert.deepEqual(save.metadata, { keep: 'legacy' }); assert.equal(save.daily_date, '2026-11-03');
  assert.ok(Array.isArray(save.task_taken));
});

test('real world tick preserves corrupt recharge and retries pending after repair', t => {
  const f = fixture(t); f.p.read<any>('recharge').vip_cum.recruitFamous = 6; f.p.markDirty('recharge'); f.p.set('unrelated', { pending: 5 });
  f.corrupt('{broken'); f.advance(35);
  const before = f.db.get('SELECT data FROM role_module WHERE rid=? AND module=?', f.p.rid, 'recharge');
  assert.doesNotThrow(() => (f.world as any).tick());
  assert.deepEqual(f.db.get('SELECT data FROM role_module WHERE rid=? AND module=?', f.p.rid, 'recharge'), before);
  assert.equal(f.repo.loadModule(f.p.rid, 'unrelated', undefined), undefined);
  assert.equal(f.p.read<any>('recharge').vip_cum.recruitFamous, 6);
  f.restore(); f.advance(35); (f.world as any).tick();
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'recharge', null).vip_cum.recruitFamous, 6);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 5 });
});

test('partial SQL failure retains all recharge and economic work for exact retry', t => {
  const f = fixture(t); f.p.read<any>('recharge').task_taken.push(2); f.p.markDirty('recharge'); f.p.set('unrelated', { pending: 8 });
  const before = f.sql(), pending = structuredClone(f.p.read('recharge')), save = f.repo.saveModule.bind(f.repo);
  let writes = 0;
  f.repo.saveModule = (...args) => { save(...args); if (++writes === 2) throw Error('partial recharge write'); };
  assert.equal(f.p.flush(true), false); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('recharge'), pending);
  f.repo.saveModule = save; assert.equal(f.p.flush(true), true);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'recharge', undefined), pending);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 8 });
});

test('actual takeover and role switch preserve malformed recharge until repair', async t => {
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
  assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'recharge', null).reward_his, [1]);
});

test('real VIP task counter survives refused cross-domain commit and exact retry', t => {
  const f = fixture(t);
  bumpVipTask(f.p, 'recruitFamous', 10);
  const pending = structuredClone(f.p.read('recharge'));
  f.corrupt('null'); const before = f.sql();
  assert.throws(() => f.p.commitMutation(() => f.p.set('unrelated', { committed: 1 })));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('recharge'), pending);
  assert.equal(f.p.read<any>('recharge').vip_cum.recruitFamous, 13);
  f.restore(); assert.equal(f.p.flush(true), true);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'recharge', undefined), pending);
  assert.equal(f.repo.loadModule(f.p.rid, 'unrelated', undefined), undefined);
  assert.deepEqual(new Player(f.repo, f.repo.getRole(f.p.rid)!).read('recharge'), pending);
});

test('first refused recharge query installs save protection without a login hook', t => {
  const f = fixture(t), repo = new Repo(f.db), p = new Player(repo, f.repo.getRole(f.p.rid)!);
  p.read('recharge'); p.set('unrelated', { pending: 1 });
  const handlers = new Map<number, Function>();
  new RechargeModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const world = Object.create(f.world); world.deps = { ...f.world.deps, repo };
  const session = Object.create(f.session); session.player = p;
  f.corrupt('{broken'); const before = f.sql();
  handlers.get(12301)!({ session, world, cmd: 12301, data: {} });
  assert.deepEqual(f.packets.find(row => row.cmd === 12301)?.payload, { reward_his: [], is_reward_dfc: 1, six_time: 0, hundred_time: 0 });
  assert.equal(p.saveAll(), false); assert.deepEqual(f.sql(), before);
  f.restore(); assert.equal(p.flush(true), true);
  assert.deepEqual(repo.loadModule(f.p.rid, 'recharge', undefined), f.original);
});
