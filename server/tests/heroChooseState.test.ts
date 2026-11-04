import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { HeroChooseRecruitModule } from '../src/game/modules/activity/heroChooseRecruit.ts';
import { heroChooseTerm, heroChooseChoices, heroChooseSave } from '../src/game/services/heroChooseRecruit.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { assertHeroChooseSave } from '../src/game/services/heroChooseStateValidation.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { Session } from '../src/game/session.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const world = new World({ ...WORLD_DEPS(data), repo } as any); world.deps.config.openTime = 0;
  const term = heroChooseTerm(world)!; assert.ok(term);
  const a = repo.findOrCreateAccount({ account: 'choice-state-draft', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '自选保护', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const save = { start: term.start, unique: term.id, selected: heroChooseChoices(world, term)[0].uphero_id, total: 20, sinceUp: 99, freeAt: world.now() + 86400, claimed: [], dailyDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), dailyUsed: 0, metadata: { keep: 'original' } };
  p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 });
  p.set('formation', { pos: { '1': 1 } }); p.set('heroChooseRecruit', structuredClone(save));
  p.set('bag', { items: [{ id: 1000, base_id: 1000290, num: 30, bind: 0 }], next_id: 1001 });
  p.set('wallet', { res: { '-3': 10000 } }); assert.ok(p.flush(true));
  const packets: any[] = [], handlers = new Map<number, any>(), session: any = { player: p, world, send: (cmd: number, data: any) => packets.push({ cmd, data: structuredClone(data) }) };
  world.onlineByRid.set(p.rid, session); for (const module of [new HeroChooseRecruitModule(), new ActivityCommonModule(), new DrawStatisticsModule()]) module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  return { db, repo, save, packets, world, term, get p() { return p; }, cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; world.onlineByRid.set(p.rid, session); },
    corrupt(raw: string) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'heroChooseRecruit'); },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    call(cmd: number, args?: any) { packets.length = 0; handlers.get(cmd)({ cmd, world, session, data: args ?? (cmd === 19340 ? { activity_id: term.activityId } : cmd === 19341 ? { times: 10 } : cmd === 19342 ? { base_id: heroChooseChoices(world, term)[1].uphero_id } : { stage: 10 }) }); return packets.findLast(r => r.cmd === cmd)?.data; } };
}
const bad = [null, [], 7, { field: "selected", value: "105140" }, { field: "selected", value: null }, { field: 'total', value: '20' }, { field: 'sinceUp', value: '59' }, { field: 'freeAt', value: null },
  { field: 'claimed', value: {} }, { field: 'claimed', value: ['20'] }, { field: 'dailyUsed', value: '0' },
  { field: 'dailyDay', value: '9999x' }, { field: 'total', value: -1 }, { field: 'unique', value: '1058002' }, { field: 'start', value: null }];
for (const value of bad) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19340, 19341, 19342, 19343]) {
  test(`damaged hero choice recruit ${JSON.stringify(value)} ${source} ${cmd} refuses without fees awards or evidence loss`, t => {
    const f = fixture(t), damaged = value && !Array.isArray(value) && typeof value === 'object' ? { ...f.save, [value.field]: value.value } : value;
    if (source === 'pending') f.p.set('heroChooseRecruit', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('heroChooseRecruit')), dirty = f.p.dirtyCount;
    let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
    if (cmd === 19340) assert.ok(!reply || (reply.status === 2 && reply.stage_list.length === 0)); else assert.equal(reply?.res, 0);
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('heroChooseRecruit'), pending); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(p => [12011, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
  });
}
for (const warm of [true, false]) for (const cmd of [19340, 19341, 19342, 19343]) test(`malformed hero choice recruit JSON remains durable: ${warm}/${cmd}`, t => {
  const f = fixture(t); f.corrupt('{"total":'); if (!warm) f.cold(); const before = f.sql(); let reply: any;
  assert.doesNotThrow(() => { reply = f.call(cmd); }); if (cmd === 19340) assert.ok(!reply || reply.status === 2); else assert.equal(reply?.res, 0);
  assert.deepEqual(f.sql(), before);
});

for (const field of ['start', 'unique', 'selected', 'total', 'sinceUp', 'freeAt']) test('required native choice core rejects missing or unsafe values: ' + field, t => {
  const f = fixture(t);
  for (const value of [undefined, NaN, Infinity, -1, 0.5, true, [], {}, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => assertHeroChooseSave({ ...f.save, [field]: value }));
  if (field !== 'sinceUp') assert.throws(() => assertHeroChooseSave({ ...f.save, [field]: field === 'total' ? 32768 : 0x80000000 }));
});
test('daily date schema preserves legacy empty/missing and real future/leap days, refusing malformed calendar evidence', t => {
  const f = fixture(t);
  for (const value of [undefined, '', '2024-02-29', '2099-12-31']) assert.doesNotThrow(() => assertHeroChooseSave({ ...f.save, dailyDay: value }));
  for (const value of [null, 20261104, true, '2026-02-29', '2026-02-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-1-01']) assert.throws(() => assertHeroChooseSave({ ...f.save, dailyDay: value }));
  for (const value of [NaN, Infinity, -1, '0', 0.5, 0x80000000]) assert.throws(() => assertHeroChooseSave({ ...f.save, dailyUsed: value }));
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) for (const kind of ['json', 'total']) test(`registered owning validator preserves ${kind} SQL and legitimate pending until repair: ${mode}`, t => {
  const f = fixture(t); assert.equal(f.call(19340).status, 1);
  f.corrupt(kind === 'json' ? '{"total":' : JSON.stringify({ ...f.save, total: '20' }));
  const pending = { ...f.save, total: 21 }; f.p.set('heroChooseRecruit', pending); f.p.set('unrelated', { pending: 7 }); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => f.p.set('wallet', { res: {} })));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'heroChooseRecruit', pending));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('heroChooseRecruit'), pending);
  f.corrupt(JSON.stringify(f.save)); assert.ok(f.p.flush(true)); assert.deepEqual(f.repo.loadModule(f.p.rid, 'heroChooseRecruit', undefined), pending);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
});
for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test('pending nonfinite choice count cannot overwrite healthy durable state: ' + mode, t => {
  const f = fixture(t); f.call(19340); f.p.set('heroChooseRecruit', { ...f.save, total: NaN }); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => {}));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'heroChooseRecruit', f.p.peek('heroChooseRecruit')));
  assert.deepEqual(f.sql(), before); assert.ok(Number.isNaN(f.p.peek<any>('heroChooseRecruit').total));
});

for (const kind of ['broken', 'selection']) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19002, 12390]) test(`shared directory/stat query isolates bad choice state and retains other entries: ${kind}/${source}/${cmd}`, t => {
  const f = fixture(t), ordinary = f.call(cmd); assert.ok(f.p.flush(true));
  const damaged = kind === 'selection' ? { ...f.save, selected: 1000180 } : { ...f.save, total: '20' };
  if (source === 'pending') f.p.set('heroChooseRecruit', damaged);
  else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
  f.p.set('unrelated', { pending: 7 }); const before = f.sql(), dirty = f.p.dirtyCount, pending = structuredClone(f.p.peek('heroChooseRecruit'));
  let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
  if (cmd === 19002) {
    const select = (r: any) => r.activity_id === f.term.activityId && r.entrance === f.term.entrance;
    assert.equal(reply.activity_list.find(select).status, 2);
    assert.deepEqual(reply.activity_list.filter((r: any) => !select(r)), ordinary.activity_list.filter((r: any) => !select(r)));
  } else {
    assert.deepEqual(reply.stat_list.find((r: any) => r.type === 14), { type: 14, today_num: 0, max: 0 });
    assert.deepEqual(reply.stat_list.filter((r: any) => r.type !== 14), ordinary.stat_list.filter((r: any) => r.type !== 14));
  }
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.p.peek('heroChooseRecruit'), pending);
});

for (const paid of ['ticket', 'gold', 'free']) for (const source of ['warm-sql', 'cold-sql', 'pending']) test(`choice ${paid} refuses corrupted evidence before cost/cooldown/extra EXP: ${source}`, t => {
  const f = fixture(t); if (paid === 'gold') f.p.set('bag', { items: [], next_id: 1 });
  if (paid === 'free') f.p.set('heroChooseRecruit', { ...f.save, freeAt: 0 }); assert.ok(f.p.flush(true));
  const damaged = { ...f.p.read<any>('heroChooseRecruit'), sinceUp: '59' };
  if (source === 'pending') f.p.set('heroChooseRecruit', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
  const before = f.sql(), dirty = f.p.dirtyCount; assert.equal(f.call(19341, { times: paid === 'free' ? 1 : 10 }).res, 0);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.packets.map(p => p.cmd), [19341]);
});

for (const cmd of [19341, 19343]) test('partial choice write rolls back complete fees rewards claims and pending then retries once: ' + cmd, t => {
  const f = fixture(t); f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('heroChooseRecruit')), dirty = f.p.dirtyCount;
  const save = f.repo.saveModule.bind(f.repo); let reached = false;
  f.repo.saveModule = (...args) => { save(...args); if (args[1] === 'heroChooseRecruit') { reached = true; throw Error('partial choice write'); } };
  assert.equal(f.call(cmd).res, 0); assert.ok(reached); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('heroChooseRecruit'), pending); assert.equal(f.p.dirtyCount, dirty);
  assert.deepEqual(f.packets.map(p => p.cmd), [cmd]); f.repo.saveModule = save; assert.equal(f.call(cmd).res, 1);
  const restored = new Player(f.repo, f.repo.getRole(f.p.rid)!); const actual = restored.read<any>('heroChooseRecruit');
  if (cmd === 19341) { assert.equal(actual.total, 30); assert.equal(restored.read<any>('hero').heroes.length, 11); assert.equal(restored.read<any>('bag').items[0].num, 20); }
  else { assert.deepEqual(actual.claimed, [10]); assert.equal(restored.read<any>('bag').items.filter((i: any) => i.base_id === 1000290).reduce((n: number, i: any) => n + i.num, 0), 32); assert.equal(f.call(cmd).res, 0); }
  assert.deepEqual(restored.read('unrelated'), { pending: 7 });
});

for (const days of [{}, { dailyDay: '', dailyUsed: 0 }, { dailyDay: '2099-12-31', dailyUsed: 0 }]) test('legacy daily omissions/future date, duplicate unknown claims and metadata remain unchanged by reads: ' + JSON.stringify(days), t => {
  const f = fixture(t); const save: any = { ...f.save, claimed: [0, 999999, 10, 10] }; delete save.dailyDay; delete save.dailyUsed; Object.assign(save, days);
  f.corrupt(JSON.stringify(save)); f.cold(); const before = f.sql(); const info = f.call(19340); assert.equal(info.status, 1); assert.equal(info.stage_list.find((r: any) => r.stage === 10).status, 2);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, 0); assert.deepEqual(f.p.read('heroChooseRecruit'), save);
  assert.equal(f.call(19343).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19341).res, 1); const actual = f.repo.loadModule<any>(f.p.rid, 'heroChooseRecruit', undefined);
  assert.deepEqual(actual.claimed, save.claimed); assert.deepEqual(actual.metadata, save.metadata);
  assert.equal(actual.dailyDay, days.dailyDay || f.save.dailyDay); assert.equal(actual.dailyUsed, 10);
});

test('valid old term resets only period state on successful draw while carrying future daily quota', t => {
  const f = fixture(t), old = { ...f.save, start: f.term.start - 7 * 86400, unique: f.term.id + 999, total: 100, sinceUp: 59,
    claimed: [10, 30], dailyDay: '2099-12-31', dailyUsed: 998 };
  f.corrupt(JSON.stringify(old)); f.cold(); const before = f.sql(); assert.equal(f.call(19340).cur_stage, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19341).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19341, { times: 1 }).res, 1); const actual = f.repo.loadModule<any>(f.p.rid, 'heroChooseRecruit', undefined);
  assert.equal(actual.start, f.term.start); assert.equal(actual.unique, f.term.id); assert.equal(actual.total, 1); assert.deepEqual(actual.claimed, []);
  assert.equal(actual.dailyDay, '2099-12-31'); assert.equal(actual.dailyUsed, 999);
});

test('native int16 final cumulative boundary is exact and the next draw refuses without payment', t => {
  const f = fixture(t); f.p.set('heroChooseRecruit', { ...f.save, total: 32766 }); assert.ok(f.p.flush(true));
  assert.equal(f.call(19341, { times: 1 }).res, 1); assert.equal(f.call(19340).cur_stage, 32767); const before = f.sql();
  assert.equal(f.call(19341, { times: 1 }).res, 0); assert.deepEqual(f.sql(), before);
});

for (const kind of ['broken', 'selection']) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [10006, 10007]) test(`choice state refuses login before binding/takeover and repair can retry: ${kind}/${source}/${cmd}`, async t => {
  const f = fixture(t), world = new World({ ...WORLD_DEPS(data), repo: f.repo } as any);
  const session = new Session({ id: 'choice-candidate', close() {} } as any, { sendFrame() {} } as any, world);
  session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
  const previous = new Session({ id: 'choice-owner', close() {} } as any, { sendFrame() {} } as any, world);
  if (source !== 'cold-sql') { previous.player = f.p; previous.account = session.account; world.addSession(previous); world.addOnline(previous); }
  const damaged = kind === 'selection' ? { ...f.save, selected: 1000180 } : { ...f.save, total: '20' };
  if (source === 'pending') f.p.set('heroChooseRecruit', damaged); else f.corrupt(JSON.stringify(damaged));
  const before = f.sql(), packets: any[] = [], handlers = new Map<number, any>(); new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const context = { session, world, cmd, data: { rid: f.p.rid }, reply: (_cmd: number, payload: any) => packets.push(payload) };
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /自选新将存档异常/);
  assert.equal(session.player, null); assert.equal(session.state, 1); assert.deepEqual(f.sql(), before); assert.equal(world.getOnline(f.p.rid), source === 'cold-sql' ? undefined : previous);
  if (source === 'pending') f.p.set('heroChooseRecruit', structuredClone(f.save)); else f.corrupt(JSON.stringify(f.save));
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 1); assert.equal(session.player?.rid, f.p.rid); assert.equal(world.getOnline(f.p.rid), session);
});

for (const selected of [0, 1000180, 2147483647]) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19340, 19341, 19342, 19343]) test('known-period choice must belong to the original four UPs: ' + selected + '/' + source + '/' + cmd, t => {
  const f = fixture(t), bad = { ...f.save, total: 30, selected };
  if (source === 'pending') f.p.set('heroChooseRecruit', bad); else { f.corrupt(JSON.stringify(bad)); if (source === 'cold-sql') f.cold(); }
  const before = f.sql(), dirty = f.p.dirtyCount, pending = structuredClone(f.p.peek('heroChooseRecruit'));
  const reply = f.call(cmd, cmd === 19343 ? { stage: 30 } : undefined);
  if (cmd === 19340) assert.equal(reply.status, 2); else assert.equal(reply.res, 0);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.p.peek('heroChooseRecruit'), pending);
  assert.ok(!f.packets.some(p => [12011, 17000, 17001, 17021, 20000, 20002, 19344, 12391].includes(p.cmd)));
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test('ordinary choice read retains known-period selection protection for later save: ' + mode, t => {
  const f = fixture(t); assert.equal(f.call(19340).status, 1);
  assert.deepEqual(heroChooseSave(f.p, data), f.save);
  f.corrupt(JSON.stringify({ ...f.save, selected: 1000180, total: 30 })); f.p.markDirty('heroChooseRecruit'); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => {}));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'heroChooseRecruit', f.save));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('heroChooseRecruit'), f.save);
});

test('valid pending selection switch preserves complete pity, cumulative, free and claim evidence', t => {
  const f = fixture(t), choices = heroChooseChoices(f.world, f.term);
  const pending = { ...f.save, selected: choices[1].uphero_id, total: 31, sinceUp: 98, dailyUsed: 7, claimed: [10] };
  f.p.set('heroChooseRecruit', pending);
  assert.equal(f.call(19342, { base_id: choices[2].uphero_id }).res, 1);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'heroChooseRecruit', undefined), { ...pending, selected: choices[2].uphero_id });
  assert.deepEqual(f.packets.map(p => p.cmd), [19342, 19344]);
});

test('selection SQL write-after failure rolls back selection and notifications then retries exactly', t => {
  const f = fixture(t), chosen = heroChooseChoices(f.world, f.term)[1].uphero_id; f.p.set('unrelated', { pending: 7 });
  const before = f.sql(), pending = structuredClone(f.p.peek('heroChooseRecruit')), dirty = f.p.dirtyCount;
  const save = f.repo.saveModule.bind(f.repo); let reached = false;
  f.repo.saveModule = (...args) => { save(...args); if (args[1] === 'heroChooseRecruit') { reached = true; throw Error('selection write-after'); } };
  assert.equal(f.call(19342, { base_id: chosen }).res, 0); assert.ok(reached);
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('heroChooseRecruit'), pending); assert.equal(f.p.dirtyCount, dirty);
  assert.deepEqual(f.packets.map(p => p.cmd), [19342]); f.repo.saveModule = save;
  assert.equal(f.call(19342, { base_id: chosen }).res, 1);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'heroChooseRecruit', undefined), { ...f.save, selected: chosen });
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
});

test('switching preserves99 pity, awards five actual selected fragments at30 once, and next draw grants that whole selected UP', t => {
  const f = fixture(t), chosen = heroChooseChoices(f.world, f.term)[1].uphero_id;
  f.p.set('heroChooseRecruit', { ...f.save, total: 30 }); assert.ok(f.p.flush(true));
  assert.equal(f.call(19342, { base_id: chosen }).res, 1);
  assert.equal(f.p.read<any>('heroChooseRecruit').sinceUp, 99);
  assert.equal(f.call(19343, { stage: 30 }).res, 1);
  const quantity = (id: number) => f.repo.loadModule<any>(f.p.rid, 'bag', undefined).items.filter((i: any) => i.base_id === id).reduce((n: number, i: any) => n + i.num, 0);
  assert.equal(quantity(chosen), 5); assert.equal(quantity(1000290), 30);
  assert.equal(f.call(19343, { stage: 30 }).res, 0); assert.equal(quantity(chosen), 5);
  assert.equal(f.call(19341, { times: 1 }).res, 1);
  const restored = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  assert.equal(restored.read<any>('hero').heroes.at(-1).base_id, chosen); assert.equal(restored.read<any>('hero').heroes.at(-1).star, 5);
  const actual = restored.read<any>('heroChooseRecruit'); assert.equal(actual.total, 31); assert.equal(actual.sinceUp, 0); assert.equal(actual.selected, chosen);
  assert.deepEqual(actual.claimed, [30]); assert.equal(quantity(1000290), 29); assert.equal(quantity(chosen), 5); assert.deepEqual(actual.metadata, f.save.metadata);
});
