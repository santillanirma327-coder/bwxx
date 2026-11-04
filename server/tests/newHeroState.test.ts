import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { NewHeroRecruitModule } from '../src/game/modules/activity/newHeroRecruit.ts';
import { newHeroRecruitTerm } from '../src/game/services/newHeroRecruit.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { assertNewHeroRecruitSave } from '../src/game/services/newHeroRecruitStateValidation.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { Session } from '../src/game/session.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const world = new World({ ...WORLD_DEPS(data), repo } as any); world.deps.config.openTime = 0;
  const term = newHeroRecruitTerm(world)!; assert.ok(term);
  const a = repo.findOrCreateAccount({ account: 'new-hero-state-draft', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '新将保护', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const save = { start: term.start, unique: term.id, total: 20, sinceUp: 99, freeAt: world.now() + 86400, claimed: [], dailyDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), dailyUsed: 0, goldDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), goldUsed: 0, metadata: { keep: 'original' } };
  p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 });
  p.set('formation', { pos: { '1': 1 } }); p.set('newHeroRecruit', structuredClone(save));
  p.set('bag', { items: [{ id: 1000, base_id: 1000290, num: 30, bind: 0 }], next_id: 1001 });
  p.set('wallet', { res: { '-3': 10000 } }); assert.ok(p.flush(true));
  const packets: any[] = [], handlers = new Map<number, any>(), session: any = { player: p, world, send: (cmd: number, data: any) => packets.push({ cmd, data: structuredClone(data) }) };
  world.onlineByRid.set(p.rid, session);
  for (const module of [new NewHeroRecruitModule(), new ActivityCommonModule(), new DrawStatisticsModule()]) module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  return { db, repo, save, packets, world, term, get p() { return p; }, cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; world.onlineByRid.set(p.rid, session); },
    corrupt(raw: string) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'newHeroRecruit'); },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    call(cmd: number, args?: any) { packets.length = 0; handlers.get(cmd)({ cmd, world, session, data: args ?? (cmd === 19078 ? { activity_id: term.activityId } : cmd === 19079 ? { times: 10 } : { stage: 10 }) }); return packets.findLast(r => r.cmd === cmd)?.data; } };
}
const bad = [null, [], 7, { field: 'total', value: '20' }, { field: 'sinceUp', value: '59' }, { field: 'freeAt', value: null },
  { field: 'claimed', value: {} }, { field: 'claimed', value: ['20'] }, { field: 'dailyUsed', value: '0' },
  { field: 'goldDay', value: '9999x' }, { field: 'goldUsed', value: '0' }, { field: 'goldUsed', value: -20 }, { field: 'goldUsed', value: 32768 }, { field: 'dailyDay', value: '9999x' }, { field: 'total', value: -1 }, { field: 'unique', value: '1058002' }, { field: 'start', value: null }];
for (const value of bad) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19078, 19079, 19080]) {
  test(`damaged new hero recruit ${JSON.stringify(value)} ${source} ${cmd} refuses without fees awards or evidence loss`, t => {
    const f = fixture(t), damaged = value && !Array.isArray(value) && typeof value === 'object' ? { ...f.save, [value.field]: value.value } : value;
    if (source === 'pending') f.p.set('newHeroRecruit', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('newHeroRecruit')), dirty = f.p.dirtyCount;
    let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
    if (cmd === 19078) assert.ok(!reply || (reply.status === 2 && reply.stage_list.length === 0)); else assert.equal(reply?.res, 0);
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('newHeroRecruit'), pending); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(p => [12011, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
  });
}
for (const warm of [true, false]) for (const cmd of [19078, 19079, 19080]) test(`malformed new hero recruit JSON remains durable: ${warm}/${cmd}`, t => {
  const f = fixture(t); f.corrupt('{"total":'); if (!warm) f.cold(); const before = f.sql(); let reply: any;
  assert.doesNotThrow(() => { reply = f.call(cmd); }); if (cmd === 19078) assert.ok(!reply || reply.status === 2); else assert.equal(reply?.res, 0);
  assert.deepEqual(f.sql(), before);
});

for (const field of ['start', 'unique', 'total', 'sinceUp', 'freeAt']) test('required native new hero core rejects missing or unsafe values: ' + field, t => {
  const f = fixture(t);
  for (const value of [undefined, NaN, Infinity, -1, 0.5, true, [], {}, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => assertNewHeroRecruitSave({ ...f.save, [field]: value }));
  if (field !== 'sinceUp') assert.throws(() => assertNewHeroRecruitSave({ ...f.save, [field]: field === 'total' ? 32768 : 0x80000000 }));
});
test('daily date schema preserves legacy empty/missing and real future/leap days, refusing malformed calendar evidence', t => {
  const f = fixture(t);
  for (const value of [undefined, '', '2024-02-29', '2099-12-31']) assert.doesNotThrow(() => assertNewHeroRecruitSave({ ...f.save, dailyDay: value }));
  for (const value of [null, 20261104, true, '2026-02-29', '2026-02-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-1-01']) assert.throws(() => assertNewHeroRecruitSave({ ...f.save, dailyDay: value }));
  for (const value of [NaN, Infinity, -1, '0', 0.5, 0x80000000]) assert.throws(() => assertNewHeroRecruitSave({ ...f.save, dailyUsed: value }));
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) for (const kind of ['json', 'total']) test(`registered owning validator preserves ${kind} SQL and legitimate pending until repair: ${mode}`, t => {
  const f = fixture(t); assert.equal(f.call(19078).status, 1);
  f.corrupt(kind === 'json' ? '{"total":' : JSON.stringify({ ...f.save, total: '20' }));
  const pending = { ...f.save, total: 21 }; f.p.set('newHeroRecruit', pending); f.p.set('unrelated', { pending: 7 }); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => f.p.set('wallet', { res: {} })));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'newHeroRecruit', pending));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('newHeroRecruit'), pending);
  f.corrupt(JSON.stringify(f.save)); assert.ok(f.p.flush(true)); assert.deepEqual(f.repo.loadModule(f.p.rid, 'newHeroRecruit', undefined), pending);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
});
for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test('pending nonfinite new hero count cannot overwrite healthy durable state: ' + mode, t => {
  const f = fixture(t); f.call(19078); f.p.set('newHeroRecruit', { ...f.save, total: NaN }); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => {}));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'newHeroRecruit', f.p.peek('newHeroRecruit')));
  assert.deepEqual(f.sql(), before); assert.ok(Number.isNaN(f.p.peek<any>('newHeroRecruit').total));
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19002, 12390]) test(`shared directory/stat query isolates bad new hero state and retains other entries: ${source}/${cmd}`, t => {
  const f = fixture(t), ordinary = f.call(cmd); assert.ok(f.p.flush(true));
  if (source === 'pending') f.p.set('newHeroRecruit', { ...f.save, total: '20' });
  else { f.corrupt('{"total":'); if (source === 'cold-sql') f.cold(); }
  f.p.set('unrelated', { pending: 7 }); const before = f.sql(), dirty = f.p.dirtyCount, pending = structuredClone(f.p.peek('newHeroRecruit'));
  let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
  if (cmd === 19002) {
    const select = (r: any) => r.activity_id === f.term.activityId && r.entrance === f.term.entrance;
    assert.equal(reply.activity_list.find(select).status, 2);
    assert.deepEqual(reply.activity_list.filter((r: any) => !select(r)), ordinary.activity_list.filter((r: any) => !select(r)));
  } else {
    assert.deepEqual(reply.stat_list.find((r: any) => r.type === 8), { type: 8, today_num: 0, max: 0 });
    assert.deepEqual(reply.stat_list.filter((r: any) => r.type !== 8), ordinary.stat_list.filter((r: any) => r.type !== 8));
  }
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.p.peek('newHeroRecruit'), pending);
});

for (const paid of ['ticket', 'gold', 'free']) for (const source of ['warm-sql', 'cold-sql', 'pending']) test(`new hero ${paid} refuses corrupted evidence before cost/cooldown/extra EXP: ${source}`, t => {
  const f = fixture(t); if (paid === 'gold') f.p.set('bag', { items: [], next_id: 1 });
  if (paid === 'free') f.p.set('newHeroRecruit', { ...f.save, freeAt: 0 }); assert.ok(f.p.flush(true));
  const damaged = { ...f.p.read<any>('newHeroRecruit'), sinceUp: '59' };
  if (source === 'pending') f.p.set('newHeroRecruit', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
  const before = f.sql(), dirty = f.p.dirtyCount; assert.equal(f.call(19079, { times: paid === 'free' ? 1 : 10 }).res, 0);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.packets.map(p => p.cmd), [19079]);
});

for (const cmd of [19079, 19080]) test('partial new hero write rolls back complete fees rewards claims and pending then retries once: ' + cmd, t => {
  const f = fixture(t); f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('newHeroRecruit')), dirty = f.p.dirtyCount;
  const save = f.repo.saveModule.bind(f.repo); let reached = false;
  f.repo.saveModule = (...args) => { save(...args); if (args[1] === 'newHeroRecruit') { reached = true; throw Error('partial new hero write'); } };
  assert.equal(f.call(cmd).res, 0); assert.ok(reached); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('newHeroRecruit'), pending); assert.equal(f.p.dirtyCount, dirty);
  assert.deepEqual(f.packets.map(p => p.cmd), [cmd]); f.repo.saveModule = save; assert.equal(f.call(cmd).res, 1);
  const restored = new Player(f.repo, f.repo.getRole(f.p.rid)!); const actual = restored.read<any>('newHeroRecruit');
  if (cmd === 19079) { assert.equal(actual.total, 30); assert.equal(restored.read<any>('hero').heroes.length, 1); assert.equal(restored.read<any>('bag').items[0].num, 20); }
  else { assert.deepEqual(actual.claimed, [10]); assert.equal(restored.read<any>('bag').items.filter((i: any) => i.base_id === 1000290).reduce((n: number, i: any) => n + i.num, 0), 32); assert.equal(f.call(cmd).res, 0); }
  assert.deepEqual(restored.read('unrelated'), { pending: 7 });
});

for (const days of [{}, { dailyDay: '', dailyUsed: 0, goldDay: '', goldUsed: 0 }, { dailyDay: '2099-12-31', dailyUsed: 0, goldDay: '2099-12-31', goldUsed: 19 }]) test('legacy daily omissions/future date, duplicate unknown claims and metadata remain unchanged by reads: ' + JSON.stringify(days), t => {
  const f = fixture(t); const save: any = { ...f.save, claimed: [0, 999999, 10, 10] }; delete save.dailyDay; delete save.dailyUsed; delete save.goldDay; delete save.goldUsed; Object.assign(save, days);
  f.corrupt(JSON.stringify(save)); f.cold(); const before = f.sql(); const info = f.call(19078); assert.equal(info.status, 1); assert.equal(info.stage_list.find((r: any) => r.stage === 10).status, 2);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, 0); assert.deepEqual(f.p.read('newHeroRecruit'), save);
  assert.equal(f.call(19080).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19079).res, 1); const actual = f.repo.loadModule<any>(f.p.rid, 'newHeroRecruit', undefined);
  assert.deepEqual(actual.claimed, save.claimed); assert.deepEqual(actual.metadata, save.metadata);
  assert.equal(actual.dailyDay, days.dailyDay || f.save.dailyDay); assert.equal(actual.dailyUsed, 10); assert.equal(actual.goldDay, days.goldDay || f.save.dailyDay); assert.equal(actual.goldUsed, days.goldUsed ?? 0);
});

test('valid old term resets only period state on successful draw while carrying future daily quota', t => {
  const f = fixture(t), old = { ...f.save, start: f.term.start - 7 * 86400, unique: f.term.id + 999, total: 100, sinceUp: 99,
    claimed: [10, 30], dailyDay: '2099-12-31', dailyUsed: 998 };
  f.corrupt(JSON.stringify(old)); f.cold(); const before = f.sql(); assert.equal(f.call(19078).cur_stage, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19079).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19079, { times: 1 }).res, 1); const actual = f.repo.loadModule<any>(f.p.rid, 'newHeroRecruit', undefined);
  assert.equal(actual.start, f.term.start); assert.equal(actual.unique, f.term.id); assert.equal(actual.total, 1); assert.deepEqual(actual.claimed, []);
  assert.equal(actual.dailyDay, '2099-12-31'); assert.equal(actual.dailyUsed, 999);
});

test('native int16 final cumulative boundary is exact and the next draw refuses without payment', t => {
  const f = fixture(t); f.p.set('newHeroRecruit', { ...f.save, total: 32766 }); assert.ok(f.p.flush(true));
  assert.equal(f.call(19079, { times: 1 }).res, 1); assert.equal(f.call(19078).cur_stage, 32767); const before = f.sql();
  assert.equal(f.call(19079, { times: 1 }).res, 0); assert.deepEqual(f.sql(), before);
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [10006, 10007]) test(`new hero state refuses login before binding/takeover and repair can retry: ${source}/${cmd}`, async t => {
  const f = fixture(t), world = new World({ ...WORLD_DEPS(data), repo: f.repo } as any);
  const session = new Session({ id: 'new-hero-candidate', close() {} } as any, { sendFrame() {} } as any, world);
  session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
  const previous = new Session({ id: 'new-hero-owner', close() {} } as any, { sendFrame() {} } as any, world);
  if (source !== 'cold-sql') { previous.player = f.p; previous.account = session.account; world.addSession(previous); world.addOnline(previous); }
  if (source === 'pending') f.p.set('newHeroRecruit', { ...f.save, total: '20' }); else f.corrupt('{"total":');
  const before = f.sql(), packets: any[] = [], handlers = new Map<number, any>(); new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const context = { session, world, cmd, data: { rid: f.p.rid }, reply: (_cmd: number, payload: any) => packets.push(payload) };
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /新将招募存档异常/);
  assert.equal(session.player, null); assert.equal(session.state, 1); assert.deepEqual(f.sql(), before); assert.equal(world.getOnline(f.p.rid), source === 'cold-sql' ? undefined : previous);
  if (source === 'pending') f.p.set('newHeroRecruit', structuredClone(f.save)); else f.corrupt(JSON.stringify(f.save));
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 1); assert.equal(session.player?.rid, f.p.rid); assert.equal(world.getOnline(f.p.rid), session);
});

for (const field of ['goldDay', 'goldUsed']) test('optional gold quota retains valid legacy values and native int16 history: ' + field, t => {
  const f = fixture(t);
  const valid = field === 'goldDay' ? [undefined, '', '2024-02-29', '2099-12-31'] : [undefined, 0, 20, 21, 32767];
  const invalid = field === 'goldDay' ? [null, 20261104, '2026-02-29', '2026-02-31', '2026-1-01'] : [null, '0', -20, 0.5, 32768, NaN, Infinity];
  for (const value of valid) assert.doesNotThrow(() => assertNewHeroRecruitSave({ ...f.save, [field]: value }));
  for (const value of invalid) assert.throws(() => assertNewHeroRecruitSave({ ...f.save, [field]: value }));
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19002, 12390]) test(`gold quota source independently closes only its directory/stat: ${source}/${cmd}`, t => {
  const f = fixture(t), ordinary = f.call(cmd); assert.ok(f.p.flush(true));
  const damaged = { ...f.save, goldUsed: -20 };
  if (source === 'pending') f.p.set('newHeroRecruit', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
  const before = f.sql(), dirty = f.p.dirtyCount, reply = f.call(cmd);
  if (cmd === 19002) {
    const select = (r: any) => r.activity_id === f.term.activityId && r.entrance === f.term.entrance;
    assert.equal(reply.activity_list.find(select).status, 2);
    assert.deepEqual(reply.activity_list.filter((r: any) => !select(r)), ordinary.activity_list.filter((r: any) => !select(r)));
  } else {
    assert.deepEqual(reply.stat_list.find((r: any) => r.type === 8), { type: 8, today_num: 0, max: 0 });
    assert.deepEqual(reply.stat_list.filter((r: any) => r.type !== 8), ordinary.stat_list.filter((r: any) => r.type !== 8));
  }
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty);
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) for (const source of ['sql', 'pending']) test(`gold quota save guard checks ${source} independently before ${mode}`, t => {
  const f = fixture(t); f.call(19078); const damaged = { ...f.save, goldUsed: -20 };
  if (source === 'pending') f.p.set('newHeroRecruit', damaged); else { f.corrupt(JSON.stringify(damaged)); f.p.markDirty('newHeroRecruit'); }
  const before = f.sql(), pending = structuredClone(f.p.peek('newHeroRecruit'));
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => {}));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'newHeroRecruit', pending));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('newHeroRecruit'), pending);
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [10006, 10007]) test(`negative gold count refuses before actual role binding/takeover: ${source}/${cmd}`, async t => {
  const f = fixture(t), world = new World({ ...WORLD_DEPS(data), repo: f.repo } as any);
  const session = new Session({ id: 'gold-candidate', close() {} } as any, { sendFrame() {} } as any, world);
  session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
  const previous = new Session({ id: 'gold-owner', close() {} } as any, { sendFrame() {} } as any, world);
  if (source !== 'cold-sql') { previous.player = f.p; previous.account = session.account; world.addSession(previous); world.addOnline(previous); }
  const damaged = { ...f.save, goldUsed: -20 };
  if (source === 'pending') f.p.set('newHeroRecruit', damaged); else f.corrupt(JSON.stringify(damaged));
  const before = f.sql(), packets: any[] = [], handlers = new Map<number, any>(); new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  await handlers.get(cmd)({ session, world, cmd, data: { rid: f.p.rid }, reply: (_cmd: number, payload: any) => packets.push(payload) });
  assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /新将招募存档异常/); assert.equal(session.player, null);
  assert.deepEqual(f.sql(), before); assert.equal(world.getOnline(f.p.rid), source === 'cold-sql' ? undefined : previous);
});

for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const value of [-20, '0', 32768]) test(`actual gold fallback refuses ${JSON.stringify(value)} quota before2500 cost: ${source}`, t => {
  const f = fixture(t); f.p.set('bag', { items: [], next_id: 1 }); assert.ok(f.p.flush(true));
  const damaged = { ...f.save, goldUsed: value };
  if (source === 'pending') f.p.set('newHeroRecruit', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
  const before = f.sql(), dirty = f.p.dirtyCount; assert.equal(f.call(19079).res, 0);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.packets.map(p => p.cmd), [19079]);
});

test('gold daily19 allows one exact250 draw to20 then refuses; tokens still work and do not count as gold draws', t => {
  const f = fixture(t); f.p.set('bag', { items: [], next_id: 1 }); f.p.set('newHeroRecruit', { ...f.save, goldUsed: 19 }); assert.ok(f.p.flush(true));
  assert.equal(f.call(19079, { times: 1 }).res, 1); let actual = f.repo.loadModule<any>(f.p.rid, 'newHeroRecruit', undefined);
  assert.equal(actual.goldUsed, 20); assert.equal(actual.dailyUsed, 1); assert.equal(actual.total, 21); assert.equal(actual.sinceUp, 0);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-3'], 9750);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'bag', undefined).items.find((i: any) => i.base_id === f.term.config.hero_id).num, 50);
  const before = f.sql(); assert.equal(f.call(19079, { times: 1 }).res, 0); assert.deepEqual(f.sql(), before);
  f.p.set('bag', { items: [{ id: 1000, base_id: 1000290, num: 10, bind: 0 }], next_id: 1001 }); assert.ok(f.p.flush(true));
  assert.equal(f.call(19079).res, 1); actual = f.repo.loadModule<any>(f.p.rid, 'newHeroRecruit', undefined);
  assert.equal(actual.goldUsed, 20); assert.equal(actual.dailyUsed, 11); assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-3'], 9750);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'hero', undefined).heroes.length, 1);
});

test('partial gold write rolls back exact fee fragment EXP ledger quotas and all effects, retry costs once', t => {
  const f = fixture(t); f.p.set('bag', { items: [], next_id: 1 }); assert.ok(f.p.flush(true)); f.p.set('unrelated', { keep: 7 });
  const before = f.sql(), dirty = f.p.dirtyCount, save = f.repo.saveModule.bind(f.repo); let reached = false;
  f.repo.saveModule = (...args) => { save(...args); if (args[1] === 'newHeroRecruit') { reached = true; throw Error('gold write-after'); } };
  assert.equal(f.call(19079).res, 0); assert.ok(reached); assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.packets.map(p => p.cmd), [19079]);
  f.repo.saveModule = save; assert.equal(f.call(19079).res, 1);
  const actual = f.repo.loadModule<any>(f.p.rid, 'newHeroRecruit', undefined), wallet = f.repo.loadModule<any>(f.p.rid, 'wallet', undefined);
  assert.equal(actual.total, 30); assert.equal(actual.dailyUsed, 10); assert.equal(actual.goldUsed, 10); assert.equal(wallet.res['-3'], 7500);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'activity', undefined).consume.total, 2500); assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { keep: 7 });
  assert.ok(f.packets.some(p => p.cmd === 19330)); assert.equal(f.repo.loadModule<any>(f.p.rid, 'hero', undefined).heroes.length, 1);
});

test('older period and future gold day preserve20 used so period projection cannot reopen gold quota', t => {
  const f = fixture(t), old = { ...f.save, start: f.term.start - 7 * 86400, unique: f.term.id + 999, total: 100,
    claimed: [10, 30], goldDay: '2099-12-31', goldUsed: 20 };
  f.p.set('bag', { items: [], next_id: 1 }); f.p.set('newHeroRecruit', old); assert.ok(f.p.flush(true)); const before = f.sql();
  assert.equal(f.call(19078).gold_times, 20); assert.equal(f.call(19078).cur_stage, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19079, { times: 10 }).res, 0); assert.deepEqual(f.sql(), before);
  f.p.set('newHeroRecruit', { ...old, freeAt: 0 }); assert.ok(f.p.flush(true)); assert.equal(f.call(19079, { times: 1 }).res, 1);
  const actual = f.repo.loadModule<any>(f.p.rid, 'newHeroRecruit', undefined); assert.equal(actual.goldUsed, 20); assert.equal(actual.goldDay, '2099-12-31');
  assert.equal(actual.total, 1); assert.deepEqual(actual.claimed, []); assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', undefined).res['-3'], 10000);
});
