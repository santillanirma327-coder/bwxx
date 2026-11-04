import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { ArtifactChooseModule } from '../src/game/modules/activity/artifactChoose.ts';
import { artifactChooseTerm, artifactChooseChoices, artifactChooseSave } from '../src/game/services/artifactChoose.ts';
import { assertArtifactChooseSave } from '../src/game/services/artifactChooseStateValidation.ts';
import { artifactCountOf } from '../src/game/modules/artifact.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { DrawStatisticsModule } from '../src/game/modules/drawStatistics.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { Session } from '../src/game/session.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const world = new World({ ...WORLD_DEPS(data), repo } as any); world.deps.config.openTime = 0;
  const term = artifactChooseTerm(world)!; assert.ok(term);
  const a = repo.findOrCreateAccount({ account: 'artifact-choice-state-draft', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '自选宝保护', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  const save = { start: term.start, unique: term.id, selected: artifactChooseChoices(world, term)[0].artifact_id, total: 20, sinceAncient: 99, freeAt: world.now() + 86400, claimed: [], dailyDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), dailyUsed: 0, viewed: false, metadata: { keep: 'original' } };
  p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 });
  p.set('formation', { pos: { '1': 1 } }); p.set('artifactChoose', structuredClone(save));
  p.set('bag', { items: [{ id: 1000, base_id: 1000270, num: 30, bind: 0 }], next_id: 1001 });
  p.set('wallet', { res: { '-3': 10000 } }); assert.ok(p.flush(true));
  const packets: any[] = [], handlers = new Map<number, any>(), session: any = { player: p, world, send: (cmd: number, data: any) => packets.push({ cmd, data: structuredClone(data) }) };
  world.onlineByRid.set(p.rid, session); for (const module of [new ArtifactChooseModule(), new ActivityCommonModule(), new DrawStatisticsModule()]) module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  return { db, repo, save, packets, world, term, get p() { return p; }, cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; world.onlineByRid.set(p.rid, session); },
    corrupt(raw: string) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, p.rid, 'artifactChoose'); },
    sql: () => db.all('SELECT * FROM role_module ORDER BY module'),
    call(cmd: number, args?: any) { packets.length = 0; handlers.get(cmd)({ cmd, world, session, data: args ?? (cmd === 19380 ? { activity_id: term.activityId } : cmd === 19382 ? { times: 10 } : cmd === 19381 ? { base_id: artifactChooseChoices(world, term)[1].artifact_id } : { stage: 10 }) }); return packets.findLast(r => r.cmd === cmd)?.data; } };
}
const bad = [null, [], 7, { field: 'viewed', value: 'false' }, { field: 'viewed', value: 0 }, { field: 'viewed', value: null }, { field: "selected", value: "105140" }, { field: "selected", value: null }, { field: 'total', value: '20' }, { field: 'sinceAncient', value: '59' }, { field: 'freeAt', value: null },
  { field: 'claimed', value: {} }, { field: 'claimed', value: ['20'] }, { field: 'dailyUsed', value: '0' },
  { field: 'dailyDay', value: '9999x' }, { field: 'total', value: -1 }, { field: 'unique', value: '1058002' }, { field: 'start', value: null }];
for (const value of bad) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19380, 19382, 19381, 19383, 19385]) {
  test(`damaged artifact choice ${JSON.stringify(value)} ${source} ${cmd} refuses without fees awards or evidence loss`, t => {
    const f = fixture(t), damaged = value && !Array.isArray(value) && typeof value === 'object' ? { ...f.save, [value.field]: value.value } : value;
    if (source === 'pending') f.p.set('artifactChoose', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
    f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('artifactChoose')), dirty = f.p.dirtyCount;
    let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
    if (cmd === 19380) assert.ok(!reply || (reply.status === 2 && reply.stage_list.length === 0)); else assert.equal(reply?.res, 0);
    assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('artifactChoose'), pending); assert.equal(f.p.dirtyCount, dirty);
    assert.ok(!f.packets.some(p => [12011, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
  });
}
for (const warm of [true, false]) for (const cmd of [19380, 19382, 19381, 19383]) test(`malformed artifact choice JSON remains durable: ${warm}/${cmd}`, t => {
  const f = fixture(t); f.corrupt('{"total":'); if (!warm) f.cold(); const before = f.sql(); let reply: any;
  assert.doesNotThrow(() => { reply = f.call(cmd); }); if (cmd === 19380) assert.ok(!reply || reply.status === 2); else assert.equal(reply?.res, 0);
  assert.deepEqual(f.sql(), before);
});

for (const field of ['start', 'unique', 'selected', 'total', 'sinceAncient', 'freeAt']) test('required native choice core rejects missing or unsafe values: ' + field, t => {
  const f = fixture(t);
  for (const value of [undefined, NaN, Infinity, -1, 0.5, true, [], {}, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => assertArtifactChooseSave({ ...f.save, [field]: value }));
  if (field !== 'sinceAncient') assert.throws(() => assertArtifactChooseSave({ ...f.save, [field]: field === 'total' ? 32768 : 0x80000000 }));
});
test('daily date schema preserves legacy empty/missing and real future/leap days, refusing malformed calendar evidence', t => {
  const f = fixture(t);
  for (const value of [undefined, '', '2024-02-29', '2099-12-31']) assert.doesNotThrow(() => assertArtifactChooseSave({ ...f.save, dailyDay: value }));
  for (const value of [null, 20261104, true, '2026-02-29', '2026-02-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-1-01']) assert.throws(() => assertArtifactChooseSave({ ...f.save, dailyDay: value }));
  for (const value of [NaN, Infinity, -1, '0', 0.5, 0x80000000]) assert.throws(() => assertArtifactChooseSave({ ...f.save, dailyUsed: value }));
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) for (const kind of ['json', 'total']) test(`registered owning validator preserves ${kind} SQL and legitimate pending until repair: ${mode}`, t => {
  const f = fixture(t); assert.equal(f.call(19380).status, 1);
  f.corrupt(kind === 'json' ? '{"total":' : JSON.stringify({ ...f.save, total: '20' }));
  const pending = { ...f.save, total: 21 }; f.p.set('artifactChoose', pending); f.p.set('unrelated', { pending: 7 }); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => f.p.set('wallet', { res: {} })));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'artifactChoose', pending));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('artifactChoose'), pending);
  f.corrupt(JSON.stringify(f.save)); assert.ok(f.p.flush(true)); assert.deepEqual(f.repo.loadModule(f.p.rid, 'artifactChoose', undefined), pending);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
});
for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test('pending nonfinite choice count cannot overwrite healthy durable state: ' + mode, t => {
  const f = fixture(t); f.call(19380); f.p.set('artifactChoose', { ...f.save, total: NaN }); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => {}));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'artifactChoose', f.p.peek('artifactChoose')));
  assert.deepEqual(f.sql(), before); assert.ok(Number.isNaN(f.p.peek<any>('artifactChoose').total));
});

for (const kind of ['broken', 'selection']) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19002, 12390]) test(`shared directory/stat query isolates bad choice state and retains other entries: ${kind}/${source}/${cmd}`, t => {
  const f = fixture(t), ordinary = f.call(cmd); assert.ok(f.p.flush(true));
  const damaged = kind === 'selection' ? { ...f.save, selected: 1000180 } : { ...f.save, total: '20' };
  if (source === 'pending') f.p.set('artifactChoose', damaged);
  else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
  f.p.set('unrelated', { pending: 7 }); const before = f.sql(), dirty = f.p.dirtyCount, pending = structuredClone(f.p.peek('artifactChoose'));
  let reply: any; assert.doesNotThrow(() => { reply = f.call(cmd); });
  if (cmd === 19002) {
    const select = (r: any) => r.activity_id === f.term.activityId && r.entrance === f.term.entrance;
    assert.equal(reply.activity_list.find(select).status, 2);
    assert.deepEqual(reply.activity_list.filter((r: any) => !select(r)), ordinary.activity_list.filter((r: any) => !select(r)));
  } else {
    assert.deepEqual(reply.stat_list.find((r: any) => r.type === 15), { type: 15, today_num: 0, max: 0 });
    assert.deepEqual(reply.stat_list.filter((r: any) => r.type !== 15), ordinary.stat_list.filter((r: any) => r.type !== 15));
  }
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.p.peek('artifactChoose'), pending);
});

for (const paid of ['ticket', 'gold', 'free']) for (const source of ['warm-sql', 'cold-sql', 'pending']) test(`choice ${paid} refuses corrupted evidence before cost/cooldown/extra EXP: ${source}`, t => {
  const f = fixture(t); if (paid === 'gold') f.p.set('bag', { items: [], next_id: 1 });
  if (paid === 'free') f.p.set('artifactChoose', { ...f.save, freeAt: 0 }); assert.ok(f.p.flush(true));
  const damaged = { ...f.p.read<any>('artifactChoose'), sinceAncient: '59' };
  if (source === 'pending') f.p.set('artifactChoose', damaged); else { f.corrupt(JSON.stringify(damaged)); if (source === 'cold-sql') f.cold(); }
  const before = f.sql(), dirty = f.p.dirtyCount; assert.equal(f.call(19382, { times: paid === 'free' ? 1 : 10 }).res, 0);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.packets.map(p => p.cmd), [19382]);
});

for (const cmd of [19382, 19383, 19385]) test('partial choice write rolls back complete fees rewards claims and pending then retries once: ' + cmd, t => {
  const f = fixture(t); f.p.set('unrelated', { pending: 7 }); const before = f.sql(), pending = structuredClone(f.p.peek('artifactChoose')), dirty = f.p.dirtyCount;
  const save = f.repo.saveModule.bind(f.repo); let reached = false;
  f.repo.saveModule = (...args) => { save(...args); if (args[1] === 'artifactChoose') { reached = true; throw Error('partial choice write'); } };
  assert.equal(f.call(cmd).res, 0); assert.ok(reached); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('artifactChoose'), pending); assert.equal(f.p.dirtyCount, dirty);
  assert.deepEqual(f.packets.map(p => p.cmd), [cmd]); f.repo.saveModule = save; assert.equal(f.call(cmd).res, 1);
  const restored = new Player(f.repo, f.repo.getRole(f.p.rid)!); const actual = restored.read<any>('artifactChoose');
  if (cmd === 19382) { assert.equal(actual.total, 30); assert.equal(restored.read<any>('hero').heroes.length, 1); assert.equal(restored.read<any>('bag').items[0].num, 20); }
  else if (cmd === 19385) { assert.equal(actual.viewed, true); }
  else { assert.deepEqual(actual.claimed, [10]); assert.equal(restored.read<any>('bag').items.filter((i: any) => i.base_id === 1000270).reduce((n: number, i: any) => n + i.num, 0), 32); assert.equal(f.call(cmd).res, 0); }
  assert.deepEqual(restored.read('unrelated'), { pending: 7 });
});

for (const days of [{}, { dailyDay: '', dailyUsed: 0 }, { dailyDay: '2099-12-31', dailyUsed: 0 }]) test('legacy daily omissions/future date, duplicate unknown claims and metadata remain unchanged by reads: ' + JSON.stringify(days), t => {
  const f = fixture(t); const save: any = { ...f.save, claimed: [0, 999999, 10, 10] }; delete save.dailyDay; delete save.dailyUsed; Object.assign(save, days);
  f.corrupt(JSON.stringify(save)); f.cold(); const before = f.sql(); const info = f.call(19380); assert.equal(info.status, 1); assert.equal(info.stage_list.find((r: any) => r.stage === 10).status, 2);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, 0); assert.deepEqual(f.p.read('artifactChoose'), save);
  assert.equal(f.call(19383).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19382).res, 1); const actual = f.repo.loadModule<any>(f.p.rid, 'artifactChoose', undefined);
  assert.deepEqual(actual.claimed, save.claimed); assert.deepEqual(actual.metadata, save.metadata);
  assert.equal(actual.dailyDay, days.dailyDay || f.save.dailyDay); assert.equal(actual.dailyUsed, 10);
});

test('valid old term resets only period state on successful draw while carrying future daily quota', t => {
  const f = fixture(t), old = { ...f.save, start: f.term.start - 7 * 86400, unique: f.term.id + 999, total: 100, sinceAncient: 59,
    claimed: [10, 30], dailyDay: '2099-12-31', dailyUsed: 998 };
  f.corrupt(JSON.stringify(old)); f.cold(); const before = f.sql(); assert.equal(f.call(19380).cur_stage, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19382).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19382, { times: 1 }).res, 1); const actual = f.repo.loadModule<any>(f.p.rid, 'artifactChoose', undefined);
  assert.equal(actual.start, f.term.start); assert.equal(actual.unique, f.term.id); assert.equal(actual.total, 1); assert.deepEqual(actual.claimed, []);
  assert.equal(actual.dailyDay, '2099-12-31'); assert.equal(actual.dailyUsed, 999);
});

test('native int16 final cumulative boundary is exact and the next draw refuses without payment', t => {
  const f = fixture(t); f.p.set('artifactChoose', { ...f.save, total: 32766 }); assert.ok(f.p.flush(true));
  assert.equal(f.call(19382, { times: 1 }).res, 1); assert.equal(f.call(19380).cur_stage, 32767); const before = f.sql();
  assert.equal(f.call(19382, { times: 1 }).res, 0); assert.deepEqual(f.sql(), before);
});

for (const kind of ['broken', 'selection']) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [10006, 10007]) test(`choice state refuses login before binding/takeover and repair can retry: ${kind}/${source}/${cmd}`, async t => {
  const f = fixture(t), world = new World({ ...WORLD_DEPS(data), repo: f.repo } as any);
  const session = new Session({ id: 'choice-candidate', close() {} } as any, { sendFrame() {} } as any, world);
  session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
  const previous = new Session({ id: 'choice-owner', close() {} } as any, { sendFrame() {} } as any, world);
  if (source !== 'cold-sql') { previous.player = f.p; previous.account = session.account; world.addSession(previous); world.addOnline(previous); }
  const damaged = kind === 'selection' ? { ...f.save, selected: 1000180 } : { ...f.save, total: '20' };
  if (source === 'pending') f.p.set('artifactChoose', damaged); else f.corrupt(JSON.stringify(damaged));
  const before = f.sql(), packets: any[] = [], handlers = new Map<number, any>(); new LoginModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const context = { session, world, cmd, data: { rid: f.p.rid }, reply: (_cmd: number, payload: any) => packets.push(payload) };
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /自选神器存档异常/);
  assert.equal(session.player, null); assert.equal(session.state, 1); assert.deepEqual(f.sql(), before); assert.equal(world.getOnline(f.p.rid), source === 'cold-sql' ? undefined : previous);
  if (source === 'pending') f.p.set('artifactChoose', structuredClone(f.save)); else f.corrupt(JSON.stringify(f.save));
  await handlers.get(cmd)(context); assert.equal(packets.at(-1).code, 1); assert.equal(session.player?.rid, f.p.rid); assert.equal(world.getOnline(f.p.rid), session);
});

for (const selected of [0, 180, 2147483647]) for (const source of ['warm-sql', 'cold-sql', 'pending']) for (const cmd of [19380, 19382, 19381, 19383, 19385]) test('known-period choice must belong to the original four UPs: ' + selected + '/' + source + '/' + cmd, t => {
  const f = fixture(t), bad = { ...f.save, total: 30, selected };
  if (source === 'pending') f.p.set('artifactChoose', bad); else { f.corrupt(JSON.stringify(bad)); if (source === 'cold-sql') f.cold(); }
  const before = f.sql(), dirty = f.p.dirtyCount, pending = structuredClone(f.p.peek('artifactChoose'));
  const reply = f.call(cmd, cmd === 19383 ? { stage: 30 } : undefined);
  if (cmd === 19380) assert.equal(reply.status, 2); else assert.equal(reply.res, 0);
  assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, dirty); assert.deepEqual(f.p.peek('artifactChoose'), pending);
  assert.ok(!f.packets.some(p => [12011, 17000, 17001, 17021, 20000, 20002, 19384, 12391].includes(p.cmd)));
});

for (const mode of ['flush', 'saveAll', 'mutation', 'batch', 'repo']) test('ordinary choice read retains known-period selection protection for later save: ' + mode, t => {
  const f = fixture(t); assert.equal(f.call(19380).status, 1);
  assert.deepEqual(artifactChooseSave(f.p, data), f.save);
  f.corrupt(JSON.stringify({ ...f.save, selected: 1000180, total: 30 })); f.p.markDirty('artifactChoose'); const before = f.sql();
  if (mode === 'flush') assert.equal(f.p.flush(true), false);
  if (mode === 'saveAll') assert.equal(f.p.saveAll(), false);
  if (mode === 'mutation') assert.throws(() => f.p.commitMutation(() => {}));
  if (mode === 'batch') assert.throws(() => Player.commitModuleBatch(f.repo, [{ player: f.p, modules: {}, includePending: true }]));
  if (mode === 'repo') assert.throws(() => f.repo.saveModule(f.p.rid, 'artifactChoose', f.save));
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('artifactChoose'), f.save);
});

test('valid pending selection switch preserves complete pity, cumulative, free and claim evidence', t => {
  const f = fixture(t), choices = artifactChooseChoices(f.world, f.term);
  const pending = { ...f.save, selected: choices[1].artifact_id, total: 31, sinceAncient: 98, dailyUsed: 7, claimed: [10] };
  f.p.set('artifactChoose', pending);
  assert.equal(f.call(19381, { base_id: choices[2].artifact_id }).res, 1);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'artifactChoose', undefined), { ...pending, selected: choices[2].artifact_id });
  assert.deepEqual(f.packets.map(p => p.cmd), [19381, 19384]);
});

test('selection SQL write-after failure rolls back selection and notifications then retries exactly', t => {
  const f = fixture(t), chosen = artifactChooseChoices(f.world, f.term)[1].artifact_id; f.p.set('unrelated', { pending: 7 });
  const before = f.sql(), pending = structuredClone(f.p.peek('artifactChoose')), dirty = f.p.dirtyCount;
  const save = f.repo.saveModule.bind(f.repo); let reached = false;
  f.repo.saveModule = (...args) => { save(...args); if (args[1] === 'artifactChoose') { reached = true; throw Error('selection write-after'); } };
  assert.equal(f.call(19381, { base_id: chosen }).res, 0); assert.ok(reached);
  assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.peek('artifactChoose'), pending); assert.equal(f.p.dirtyCount, dirty);
  assert.deepEqual(f.packets.map(p => p.cmd), [19381]); f.repo.saveModule = save;
  assert.equal(f.call(19381, { base_id: chosen }).res, 1);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'artifactChoose', undefined), { ...f.save, selected: chosen });
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 7 });
});

test('selected30stage pays five actual fragments once and100th draw creates one actual owned artifact while preserving viewed', t => {
  const f = fixture(t), chosen = artifactChooseChoices(f.world, f.term)[1].artifact_id;
  f.p.set('artifactChoose', { ...f.save, total: 30 }); assert.ok(f.p.flush(true));
  assert.equal(f.call(19385).res, 1); assert.equal(f.call(19381, { base_id: chosen }).res, 1);
  const selected = f.repo.loadModule<any>(f.p.rid, 'artifactChoose', undefined); assert.equal(selected.sinceAncient, 99); assert.equal(selected.viewed, true);
  assert.equal(f.call(19383, { stage: 30 }).res, 1);
  const quantity = (id: number) => f.repo.loadModule<any>(f.p.rid, 'bag', undefined).items.filter((i: any) => i.base_id === id).reduce((n: number, i: any) => n + i.num, 0);
  assert.equal(quantity(chosen + 1000000), 5); assert.equal(quantity(1000270), 30);
  assert.equal(f.call(19383, { stage: 30 }).res, 0); assert.equal(quantity(chosen + 1000000), 5);
  assert.equal(f.call(19382, { times: 1 }).res, 1); const after = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  assert.equal(artifactCountOf(after, chosen), 1); assert.deepEqual(f.packets.find(p => p.cmd === 19382).data.item_list, [{ base_id: chosen, quantity: 1 }]);
  const actual = after.read<any>('artifactChoose'); assert.equal(actual.sinceAncient, 0); assert.equal(actual.total, 31); assert.equal(actual.selected, chosen); assert.equal(actual.viewed, true);
  assert.deepEqual(actual.claimed, [30]); assert.equal(quantity(1000270), 29); assert.deepEqual(actual.metadata, f.save.metadata);
});

for (const viewed of [undefined, false, true]) test('optional legacy viewed is projected without mutation and actual viewed operation changes only its marker: ' + viewed, t => {
  const f = fixture(t), save: any = { ...f.save, viewed }; if (viewed === undefined) delete save.viewed;
  delete save.dailyDay; delete save.dailyUsed; f.corrupt(JSON.stringify(save)); f.cold(); const before = f.sql();
  assert.equal(f.call(19380).red_point, viewed ? 1 : 0); assert.deepEqual(f.sql(), before); assert.equal(f.p.dirtyCount, 0);
  assert.equal(f.call(19385).res, 1); assert.deepEqual(f.repo.loadModule(f.p.rid, 'artifactChoose', undefined), { ...save, viewed: true });
  const after = f.sql(); assert.equal(f.call(19385).res, 1); assert.deepEqual(f.repo.loadModule(f.p.rid, 'artifactChoose', undefined), { ...save, viewed: true });
  assert.equal(f.p.dirtyCount, 0); assert.equal(f.call(19380).red_point, 1);
});

test('valid known period selection with later level requirement stays readable and cannot draw below original level gate', t => {
  const f = fixture(t), jade = artifactChooseChoices(f.world, f.term).find(r => r.lev >= 160); assert.ok(jade);
  f.p.set('artifactChoose', { ...f.save, selected: jade.artifact_id }); assert.ok(f.p.flush(true)); f.p.row.lev = 159;
  const before = f.sql(); assert.equal(f.call(19380).status, 1); assert.equal(f.call(19382).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19381, { base_id: jade.artifact_id }).res, 0); assert.deepEqual(f.sql(), before);
  assert.equal(f.call(19381, { base_id: artifactChooseChoices(f.world, f.term)[0].artifact_id }).res, 1);
});

