import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { RecruitModule } from '../src/game/modules/recruit.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { assertRecruitSave } from '../src/game/services/recruitState.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'recruit-state-draft', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '招募存档验证', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const recruit = { warFreeAt: 1800100000, famousFreeAt: 1800100000, pityCount: 29, warFirst: 1, metadata: { keep: 'history' } };
  p.set('hero', { heroes: [createHero(105010, 1, 30, 5)], next_id: 2, max_num: 100, buy_count: 0 });
  p.set('recruit', structuredClone(recruit)); p.set('formation', { pos: { '1': 1 } });
  p.set('bag', { items: [{ id: 1000, base_id: 1000080, num: 20, bind: 0 }], next_id: 1001 });
  p.set('wallet', { res: { [RES_ATTR.gold]: 10000, [RES_ATTR.call_score]: 0, [RES_ATTR.call_score_max]: 1000 } }); assert.ok(p.flush(true));
  const packets: any[] = [], handlers = new Map<number, any>(), session: any = { player: p, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, getOnline: () => session, broadcast() {}, log: { info() {}, warn() {}, error() {} } }; session.world = world;
  new RecruitModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  return { db, repo, recruit, packets, session, world, get p() { return p; },
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    corrupt(raw: string) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'recruit'); },
    call(cmd = 30402, args = { type: 3, times: 10 }) { packets.length = 0; handlers.get(cmd)({ cmd, data: cmd === 30402 ? args : {}, world, session }); return packets.findLast(r => r.cmd === cmd)?.payload; },
  };
}
const invalid = [null, [], 7, ...['warFreeAt', 'famousFreeAt', 'pityCount'].flatMap(key => ['29', -1, 1.5, null].map(value => ({ key, value }))),
  ...[true, '1', -1, 2].map(value => ({ key: 'warFirst', value }))];
for (const value of invalid) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [30401, 30402]) {
  test(`damaged native recruit ${JSON.stringify(value)} ${source} ${cmd} refuses without hiding or consuming evidence`, t => {
    const f = fixture(t), bad = value && !Array.isArray(value) && typeof value === 'object' ? { ...f.recruit, [value.key]: value.value } : value;
    if (source === 'pending') f.p.set('recruit', bad);
    else { f.corrupt(JSON.stringify(bad)); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('recruit')), dirty = f.p.dirtyCount;
    let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
    if (cmd === 30402) assert.equal(reply?.res, 0); else assert.equal(reply, undefined);
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('recruit'), pending); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(r => [12011, 17001, 20000, 20002, 30502].includes(r.cmd)));
  });
}
for (const warm of [true, false]) test('bad raw recruit JSON remains real evidence, warm=' + warm, t => {
  const f = fixture(t); f.corrupt('{"pityCount":'); if (!warm) f.cold(); const before = f.sql();
  assert.equal(f.call()?.res, 0); assert.deepEqual(f.sql(), before);
});

for (const key of ['warFreeAt', 'famousFreeAt', 'pityCount']) test('recruit schema refuses nonfinite, unsafe and container counter: ' + key, () => {
  for (const value of [NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, true, [], {}]) {
    assert.throws(() => assertRecruitSave({ [key]: value }));
  }
  for (const value of [0, 29, 30, Number.MAX_SAFE_INTEGER]) assert.doesNotThrow(() => assertRecruitSave({ [key]: value }));
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) for (const damaged of ['json', 'field']) {
  test(`own recruit save validator protects ${damaged} SQL after healthy information: ${mode}`, t => {
    const f = fixture(t); assert.ok(f.call(30401));
    f.corrupt(damaged === 'json' ? '{"pityCount":' : JSON.stringify({ ...f.recruit, pityCount: '29' }));
    const desired = { ...f.recruit, pityCount: 28 }; f.p.set('recruit', desired); f.p.set('unrelated', { pending: 7 });
    const before = f.sql();
    if (mode === 'flush') assert.equal(f.p.flush(true), false);
    if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
    if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => f.p.set('wallet', { res: {} })));
    if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
    if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'recruit', desired));
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('recruit'), desired);
    f.corrupt(JSON.stringify(f.recruit)); assert.ok(f.p.flush(true));
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'recruit', undefined), desired);
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
  });
}

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test('registered validator refuses bad pending before overwriting healthy SQL: ' + mode, t => {
  const f = fixture(t); assert.ok(f.call(30401)); f.p.set('recruit', { ...f.recruit, famousFreeAt: NaN });
  f.p.set('unrelated', { pending: 7 }); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => {}));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'recruit', f.p.peek('recruit')));
  assert.deepEqual(f.sql(), before); assert.ok(Number.isNaN(f.p.peek<any>('recruit').famousFreeAt));
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const kind of ['war-ticket', 'famous-ticket', 'gold', 'friend', 'score', 'free']) {
  test(`all original recruit costs refuse corrupt state before any fee or notification: ${source}/${kind}`, t => {
    const f = fixture(t); f.p.set('wallet', { res: { [RES_ATTR.gold]: 10000, [RES_ATTR.energy]: 1000, [RES_ATTR.call_score]: 2000,
      [RES_ATTR.money]: 100, [RES_ATTR.call_score_max]: 1000 } });
    f.p.set('bag', { items: kind === 'gold' ? [] : [{ id: 1000, base_id: kind === 'war-ticket' ? 1000070 : 1000080, num: 20, bind: 0 }], next_id: 1001 });
    if (kind === 'free') f.p.set('recruit', { ...f.recruit, warFreeAt: 0 });
    assert.ok(f.p.flush(true)); const bad = { ...f.p.read<any>('recruit'), pityCount: '29' };
    if (source === 'pending') f.p.set('recruit', bad); else { f.corrupt(JSON.stringify(bad)); if (source === 'cold-sql') f.cold(); }
    const before = f.sql(), dirty = f.p.dirtyCount;
    const type = kind === 'war-ticket' || kind === 'free' ? 1 : kind === 'friend' ? 2 : kind === 'score' ? 4 : 3;
    assert.equal(f.call(30402, { type, times: kind === 'free' || kind === 'score' ? 1 : 10 }).res, 0);
    assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.packets.map(p => p.cmd), [30402]);
  });
}

for (const raw of ['{"pityCount":', 'null', '{"pityCount":"29"}']) test('corrupt recruit prevents even first fixed-threshold initialization: ' + raw, t => {
  const f = fixture(t); f.p.set('wallet', { res: { [RES_ATTR.call_score]: 700 } }); assert.ok(f.p.flush(true));
  f.corrupt(raw); f.cold(); const before = f.sql(); f.call(30401);
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.packets, []);
  assert.equal(f.p.peek('wallet'), undefined); assert.equal(f.p.dirtyCount, 0);
});

for (const legacy of [{}, { warFirst: 0 }, { warFreeAt: 0, famousFreeAt: 0, pityCount: 0, warFirst: 0 }, { pityCount: 30 }, { pityCount: Number.MAX_SAFE_INTEGER }]) {
  test('optional legacy counters project read-only then only the successful draw updates them: ' + JSON.stringify(legacy), t => {
    const f = fixture(t), save = { ...legacy, metadata: { keep: 'legacy' } }; f.corrupt(JSON.stringify(save)); f.cold();
    const before = f.sql(); const info = f.call(30401); assert.equal(info.free_war, 1); assert.equal(info.free_famous, 1);
    assert.equal(info.init_left_times, Math.max(0, 30 - (legacy.pityCount ?? 0)));
    assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, 0); assert.deepEqual(f.p.read('recruit'), save);
    const random = Math.random; t.after(() => { Math.random = random; }); Math.random = () => 0;
    assert.equal(f.call(30402, { type: 3, times: 1 }).res, 1);
    const restored = new Player(f.repo, f.repo.getRole(f.p.rid)!); const actual = restored.read<any>('recruit');
    assert.equal(actual.famousFreeAt, f.world.now()); assert.equal(actual.pityCount, (legacy.pityCount ?? 0) >= 29 ? 0 : 1);
    assert.deepEqual(actual.metadata, save.metadata); assert.equal(actual.warFreeAt, legacy.warFreeAt);
    assert.equal(actual.warFirst, legacy.warFirst); assert.equal(restored.read<any>('hero').heroes.length, 2);
  });
}

test('legitimate changed pending pity stays authoritative after separate durable validation', t => {
  const f = fixture(t), random = Math.random; t.after(() => { Math.random = random; }); Math.random = () => 0;
  f.p.set('recruit', { ...f.recruit, pityCount: 27 }); assert.equal(f.call().res, 1);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'recruit', undefined).pityCount, 7);
});

for (const first of [false, true]) test('partial recruit SQL write rolls back all fees, legacy defaults and history before exact retry: first=' + first, t => {
  const f = fixture(t), random = Math.random; t.after(() => { Math.random = random; }); Math.random = () => 0;
  if (first) { f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'recruit'); f.cold(); }
  f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('recruit')), dirty = f.p.dirtyCount;
  const save = f.repo.saveModule.bind(f.repo); let reached = false;
  f.repo.saveModule = (...args) => { save(...args); if (args[1] === 'recruit') { reached = true; throw Error('partial recruit write'); } };
  assert.equal(f.call(30402, { type: 3, times: first ? 1 : 10 }).res, 0); assert.ok(reached);
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('recruit'), pending); assert.equal(f.p.dirtyCount, dirty);
  assert.deepEqual(f.packets.map(p => p.cmd), [30402]); f.repo.saveModule = save;
  assert.equal(f.call(30402, { type: 3, times: first ? 1 : 10 }).res, 1);
  const restored = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  assert.equal(restored.read<any>('hero').heroes.length, first ? 2 : 11);
  assert.equal(restored.read<any>('bag').items[0].num, first ? 20 : 10);
  assert.equal(restored.read<any>('recruit').pityCount, first ? 1 : 9);
  assert.deepEqual(restored.read('unrelated'), { pending: 7 });
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [10006, 10007]) test(`recruit login refuses before binding or takeover and can retry after repair: ${source}/${cmd}`, async t => {
  const f = fixture(t), world = new World({ ...WORLD_DEPS(data), repo: f.repo } as any);
  const session = new Session({ id: 'recruit-candidate', close() {} } as any, { sendFrame() {} } as any, world);
  session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
  const previous = new Session({ id: 'recruit-owner', close() {} } as any, { sendFrame() {} } as any, world);
  if (source !== 'cold-sql') { previous.player = f.p; previous.account = session.account; world.addSession(previous); world.addOnline(previous); }
  if (source === 'pending') f.p.set('recruit', { ...f.recruit, pityCount: '29' });
  else f.corrupt('{"pityCount":');
  const before = f.sql(), packets: any[] = [], handlers = new Map<number, any>();
  new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const context = { session, world, cmd, data: { rid: f.p.rid }, reply: (_cmd: number, payload: any) => packets.push(payload) };
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /招募存档异常/);
  assert.equal(session.player, null); assert.equal(session.state, 1); assert.deepEqual(f.sql(), before);
  assert.equal(world.getOnline(f.p.rid), source === 'cold-sql' ? undefined : previous);
  if (source === 'pending') f.p.set('recruit', structuredClone(f.recruit)); else f.corrupt(JSON.stringify(f.recruit));
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 1); assert.equal(session.player?.rid, f.p.rid); assert.equal(world.getOnline(f.p.rid), session);
});
