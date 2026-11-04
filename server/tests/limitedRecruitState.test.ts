import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { LimitedRecruitModule } from '../src/game/modules/activity/limitedRecruit.ts';
import { limitedRecruitTerm } from '../src/game/services/limitedRecruit.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { assertLimitedRecruitSave } from '../src/game/services/limitedRecruitStateValidation.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { Session } from '../src/game/session.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const world = new World({ ...WORLD_DEPS(data), repo } as any); world.deps.config.openTime = 0;
  const term = limitedRecruitTerm(world)!; assert.ok(term);
  const a = repo.findOrCreateAccount({ account: 'limited-state-draft', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '限时保护', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const save = { start: term.start, unique: term.id, total: 20, sinceUp: 59, freeAt: world.now() + 86400, claimed: [], dailyDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), dailyUsed: 0, metadata: { keep: 'original' } };
  p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 });
  p.set('formation', { pos: { '1': 1 } }); p.set('limitedRecruit', structuredClone(save));
  p.set('bag', { items: [{ id: 1000, base_id: 1000180, num: 30, bind: 0 }], next_id: 1001 });
  p.set('wallet', { res: { '-3': 10000 } }); assert.ok(p.flush(true));
  const packets: any[] = [], handlers = new Map<number, any>(), session: any = { player: p, world, send: (cmd: number, data: any) => packets.push({ cmd, data: structuredClone(data) }) };
  world.onlineByRid.set(p.rid, session);
  for (const module of [new LimitedRecruitModule(), new ActivityCommonModule(), new DrawStatisticsModule()]) module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  return { db, repo, save, packets, world, term, get p() { return p; }, cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; world.onlineByRid.set(p.rid, session); },
    corrupt(raw: string) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'limitedRecruit'); },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    call(cmd: number, args?: any) { packets.length = 0; handlers.get(cmd)({ cmd, world, session, data: args ?? (cmd === 19036 ? { activity_id: term.activityId } : cmd === 19037 ? { times: 10 } : { stage: 10 }) }); return packets.findLast(r => r.cmd === cmd)?.data; } };
}
const bad = [null, [], 7, { field: 'total', value: '20' }, { field: 'sinceUp', value: '59' }, { field: 'freeAt', value: null },
  { field: 'claimed', value: {} }, { field: 'claimed', value: ['20'] }, { field: 'dailyUsed', value: '0' },
  { field: 'dailyDay', value: '9999x' }, { field: 'total', value: -1 }, { field: 'unique', value: '1058002' }, { field: 'start', value: null }];
for (const value of bad) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19036, 19037, 19039]) {
  test(`damaged limited recruit ${JSON.stringify(value)} ${source} ${cmd} refuses without fees awards or evidence loss`, t => {
    const f = fixture(t), damaged = value && !Array.isArray(value) && typeof value === 'object' ? { ...f.save, [value.field]: value.value } : value;
    if (source === 'pending') f.p.set('limitedRecruit', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('limitedRecruit')), dirty = f.p.dirtyCount;
    let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
    if (cmd === 19036) assert.ok(!reply || (reply.status === 2 && reply.stage_list.length === 0)); else assert.equal(reply?.res, 0);
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('limitedRecruit'), pending); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(p => [12011, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
  });
}
for (const warm of [true, false]) for (const cmd of [19036, 19037, 19039]) test(`malformed limited recruit JSON remains durable: ${warm}/${cmd}`, t => {
  const f = fixture(t); f.corrupt('{"total":'); if (!warm) f.cold(); const before = f.sql(); let reply: any;
  assert.doesNotThrow(() => { reply = f.call(cmd); }); if (cmd === 19036) assert.ok(!reply || reply.status === 2); else assert.equal(reply?.res, 0);
  assert.deepEqual(f.sql(), before);
});

for (const field of ['start', 'unique', 'total', 'sinceUp', 'freeAt']) test('required native limited core rejects missing or unsafe values: ' + field, t => {
  const f = fixture(t);
  for (const value of [undefined, NaN, Infinity, -1, 0.5, true, [], {}, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => assertLimitedRecruitSave({ ...f.save, [field]: value }));
  if (field !== 'sinceUp') assert.throws(() => assertLimitedRecruitSave({ ...f.save, [field]: field === 'total' ? 32768 : 0x80000000 }));
});
test('daily date schema preserves legacy empty/missing and real future/leap days, refusing malformed calendar evidence', t => {
  const f = fixture(t);
  for (const value of [undefined, '', '2024-02-29', '2099-12-31']) assert.doesNotThrow(() => assertLimitedRecruitSave({ ...f.save, dailyDay: value }));
  for (const value of [null, 20261104, true, '2026-02-29', '2026-02-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-1-01']) assert.throws(() => assertLimitedRecruitSave({ ...f.save, dailyDay: value }));
  for (const value of [NaN, Infinity, -1, '0', 0.5, 0x80000000]) assert.throws(() => assertLimitedRecruitSave({ ...f.save, dailyUsed: value }));
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) for (const kind of ['json', 'total']) test(`registered owning validator preserves ${kind} SQL and legitimate pending until repair: ${mode}`, t => {
  const f = fixture(t); assert.equal(f.call(19036).status, 1);
  f.corrupt(kind === 'json' ? '{"total":' : JSON.stringify({ ...f.save, total: '20' }));
  const pending = { ...f.save, total: 21 }; f.p.set('limitedRecruit', pending); f.p.set('unrelated', { pending: 7 }); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => f.p.set('wallet', { res: {} })));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'limitedRecruit', pending));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('limitedRecruit'), pending);
  f.corrupt(JSON.stringify(f.save)); assert.ok(f.p.flush(true)); assert.deepEqual(f.repo.loadModule(f.p.rid, 'limitedRecruit', undefined), pending);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
});
for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test('pending nonfinite limited count cannot overwrite healthy durable state: ' + mode, t => {
  const f = fixture(t); f.call(19036); f.p.set('limitedRecruit', { ...f.save, total: NaN }); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => {}));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'limitedRecruit', f.p.peek('limitedRecruit')));
  assert.deepEqual(f.sql(), before); assert.ok(Number.isNaN(f.p.peek<any>('limitedRecruit').total));
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19002, 12390]) test(`shared directory/stat query isolates bad limited state and retains other entries: ${source}/${cmd}`, t => {
  const f = fixture(t), ordinary = f.call(cmd); assert.ok(f.p.flush(true));
  if (source === 'pending') f.p.set('limitedRecruit', { ...f.save, total: '20' });
  else { f.corrupt('{"total":'); if (source === 'cold-sql') f.cold(); }
  f.p.set('unrelated', { pending: 7 }); const before = f.sql(), dirty = f.p.dirtyCount, pending = structuredClone(f.p.peek('limitedRecruit'));
  let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
  if (cmd === 19002) {
    const select = (r: any) => r.activity_id === f.term.activityId && r.entrance === f.term.entrance;
    assert.equal(reply.activity_list.find(select).status, 2);
    assert.deepEqual(reply.activity_list.filter((r: any) => !select(r)), ordinary.activity_list.filter((r: any) => !select(r)));
  } else {
    assert.deepEqual(reply.stat_list.find((r: any) => r.type === 7), { type: 7, today_num: 0, max: 0 });
    assert.deepEqual(reply.stat_list.filter((r: any) => r.type !== 7), ordinary.stat_list.filter((r: any) => r.type !== 7));
  }
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.p.peek('limitedRecruit'), pending);
});

for (const paid of ['ticket', 'gold', 'free']) for (const source of ['warm-sql', 'cold-sql', 'pending']) test(`limited ${paid} refuses corrupted evidence before cost/cooldown/extra EXP: ${source}`, t => {
  const f = fixture(t); if (paid === 'gold') f.p.set('bag', { items: [], next_id: 1 });
  if (paid === 'free') f.p.set('limitedRecruit', { ...f.save, freeAt: 0 }); assert.ok(f.p.flush(true));
  const damaged = { ...f.p.read<any>('limitedRecruit'), sinceUp: '59' };
  if (source === 'pending') f.p.set('limitedRecruit', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
  const before = f.sql(), dirty = f.p.dirtyCount; assert.equal(f.call(19037, { times: paid === 'free' ? 1 : 10 }).res, 0);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.packets.map(p => p.cmd), [19037]);
});

for (const cmd of [19037, 19039]) test('partial limited write rolls back complete fees rewards claims and pending then retries once: ' + cmd, t => {
  const f = fixture(t); f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('limitedRecruit')), dirty = f.p.dirtyCount;
  const save = f.repo.saveModule.bind(f.repo); let reached = false;
  f.repo.saveModule = (...args) => { save(...args); if (args[1] === 'limitedRecruit') { reached = true; throw Error('partial limited write'); } };
  assert.equal(f.call(cmd).res, 0); assert.ok(reached); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('limitedRecruit'), pending); assert.equal(f.p.dirtyCount, dirty);
  assert.deepEqual(f.packets.map(p => p.cmd), [cmd]); f.repo.saveModule = save; assert.equal(f.call(cmd).res, 1);
  const restored = new Player(f.repo, f.repo.getRole(f.p.rid)!); const actual = restored.read<any>('limitedRecruit');
  if (cmd === 19037) { assert.equal(actual.total, 30); assert.equal(restored.read<any>('hero').heroes.length, 11); assert.equal(restored.read<any>('bag').items[0].num, 20); }
  else { assert.deepEqual(actual.claimed, [10]); assert.equal(restored.read<any>('bag').items.filter((i: any) => i.base_id === 1000180).reduce((n: number, i: any) => n + i.num, 0), 32); assert.equal(f.call(cmd).res, 0); }
  assert.deepEqual(restored.read('unrelated'), { pending: 7 });
});

for (const days of [{}, { dailyDay: '', dailyUsed: 0 }, { dailyDay: '2099-12-31', dailyUsed: 0 }]) test('legacy daily omissions/future date, duplicate unknown claims and metadata remain unchanged by reads: ' + JSON.stringify(days), t => {
  const f = fixture(t); const save: any = { ...f.save, claimed: [0, 999999, 10, 10] }; delete save.dailyDay; delete save.dailyUsed; Object.assign(save, days);
  f.corrupt(JSON.stringify(save)); f.cold(); const before = f.sql(); const info = f.call(19036); assert.equal(info.status, 1); assert.equal(info.stage_list.find((r: any) => r.stage === 10).status, 2);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, 0); assert.deepEqual(f.p.read('limitedRecruit'), save);
  assert.equal(f.call(19039).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19037).res, 1); const actual = f.repo.loadModule<any>(f.p.rid, 'limitedRecruit', undefined);
  assert.deepEqual(actual.claimed, save.claimed); assert.deepEqual(actual.metadata, save.metadata);
  assert.equal(actual.dailyDay, days.dailyDay || f.save.dailyDay); assert.equal(actual.dailyUsed, 10);
});

test('valid old term resets only period state on successful draw while carrying future daily quota', t => {
  const f = fixture(t), old = { ...f.save, start: f.term.start - 7 * 86400, unique: f.term.id + 999, total: 100, sinceUp: 59,
    claimed: [10, 30], dailyDay: '2099-12-31', dailyUsed: 998 };
  f.corrupt(JSON.stringify(old)); f.cold(); const before = f.sql(); assert.equal(f.call(19036).cur_stage, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19037).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19037, { times: 1 }).res, 1); const actual = f.repo.loadModule<any>(f.p.rid, 'limitedRecruit', undefined);
  assert.equal(actual.start, f.term.start); assert.equal(actual.unique, f.term.id); assert.equal(actual.total, 1); assert.deepEqual(actual.claimed, []);
  assert.equal(actual.dailyDay, '2099-12-31'); assert.equal(actual.dailyUsed, 999);
});

test('native int16 final cumulative boundary is exact and the next draw refuses without payment', t => {
  const f = fixture(t); f.p.set('limitedRecruit', { ...f.save, total: 32766 }); assert.ok(f.p.flush(true));
  assert.equal(f.call(19037, { times: 1 }).res, 1); assert.equal(f.call(19036).cur_stage, 32767); const before = f.sql();
  assert.equal(f.call(19037, { times: 1 }).res, 0); assert.deepEqual(f.sql(), before);
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [10006, 10007]) test(`limited state refuses login before binding/takeover and repair can retry: ${source}/${cmd}`, async t => {
  const f = fixture(t), world = new World({ ...WORLD_DEPS(data), repo: f.repo } as any);
  const session = new Session({ id: 'limited-candidate', close() {} } as any, { sendFrame() {} } as any, world);
  session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
  const previous = new Session({ id: 'limited-owner', close() {} } as any, { sendFrame() {} } as any, world);
  if (source !== 'cold-sql') { previous.player = f.p; previous.account = session.account; world.addSession(previous); world.addOnline(previous); }
  if (source === 'pending') f.p.set('limitedRecruit', { ...f.save, total: '20' }); else f.corrupt('{"total":');
  const before = f.sql(), packets: any[] = [], handlers = new Map<number, any>(); new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const context = { session, world, cmd, data: { rid: f.p.rid }, reply: (_cmd: number, payload: any) => packets.push(payload) };
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /限时招募存档异常/);
  assert.equal(session.player, null); assert.equal(session.state, 1); assert.deepEqual(f.sql(), before); assert.equal(world.getOnline(f.p.rid), source === 'cold-sql' ? undefined : previous);
  if (source === 'pending') f.p.set('limitedRecruit', structuredClone(f.save)); else f.corrupt(JSON.stringify(f.save));
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 1); assert.equal(session.player?.rid, f.p.rid); assert.equal(world.getOnline(f.p.rid), session);
});
