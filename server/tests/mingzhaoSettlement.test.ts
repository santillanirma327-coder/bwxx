import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { getMingzhaoSave, dayKeyOf, weekStartOf, weekDayOf } from '../src/game/modules/mingzhao.ts';
const { MingzhaoModule } = await import(process.env.MINGZHAO_MODULE || '../src/game/modules/mingzhao.ts');
import { createHero } from '../src/game/modules/hero.ts';
import { getBag } from '../src/game/services/item.ts';
import { getWallet, addRes, getByLabel } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const teams = () => [46, 47].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) }));
function fixture(t: TestContext, level = 220) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'mz-settle', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'MzSettle', lev: 220, career: 0, sex: 1, realm: 0, gold: 10000 }));
  const bases = [105090, 105100, 105110, 105120, 105060, 105070, 205090, 205100, 205110, 205120, 205060, 205070];
  p.set('hero', { heroes: bases.map((base, i) => createHero(base, i + 1, level, level === 1 ? 1 : 9)), next_id: 13, max_num: 200, buy_count: 0 });
  p.set('formation', { pos: Object.fromEntries([1, 2, 3, 4, 5, 6].map(id => [id, id])) });
  addRes(p, RES_ATTR.gold, 10000);
  const handlers = new Map<number, any>(), packets: any[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => Date.parse('2026-10-19T12:00:00+08:00') / 1000, log: { info() {}, error() {} }, invalidateRank() {}, rankEntries: () => [{ player: p }] };
  let onSend: ((cmd: number, value: any) => void) | undefined;
  const session: any = { player: p, send: (cmd: number, value: any) => { packets.push({ cmd, data: structuredClone(value) }); onSend?.(cmd, value); } };
  const module = new MingzhaoModule(); module.register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  call(11150); getMingzhaoSave(p).teams = teams();
  if (level === 1) for (let floor = 1; floor < 24; floor++) getMingzhaoSave(p).floors[1000 + floor] = 1;
  getBag(p); getWallet(p); p.markDirty('mingzhao'); assert.ok(p.flush(true));
  return { p, repo, db, world, call, packets, session, module, cold: () => new Player(repo, repo.getRole(p.rid)!), onSend: (fn: typeof onSend) => { onSend = fn; } };
}

for (const invalid of ['flat', 'duplicate-type', 'duplicate-hero', 'duplicate-position', 'cross-team', 'missing', 'base-id', 'position-zero', 'position-fraction', 'position-seven']) {
  test(`invalid roster ${invalid} cannot replace a saved team or be used by legacy challenge`, t => {
    const f = fixture(t), before = snapshot(f.p), list: any = teams();
    if (invalid === 'flat') list.splice(0, list.length, ...list[0].pos_list);
    if (invalid === 'duplicate-type') list[1].type = 46;
    if (invalid === 'duplicate-hero') list[0].pos_list[1].id = 1;
    if (invalid === 'duplicate-position') list[0].pos_list[1].pos = 1;
    if (invalid === 'cross-team') list[1].pos_list[0].id = 1;
    if (invalid === 'missing') list[0].pos_list[0].id = 99999;
    if (invalid === 'base-id') list[0].pos_list[0].id = 105090;
    if (invalid === 'position-zero') list[0].pos_list[0].pos = 0;
    if (invalid === 'position-fraction') list[0].pos_list[0].pos = 1.5;
    if (invalid === 'position-seven') list[0].pos_list[0].pos = 7;
    assert.equal(f.call(11156, { list }).res, 0); assert.deepEqual(snapshot(f.p), before);
    // Legacy corruption must enter through SQL, since normal saves now reject invalid shapes.
    const raw = JSON.stringify({ ...f.p.read<any>('mingzhao'), teams: list });
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, 'mingzhao');
    const legacy = snapshot(f.cold());
    f.session.player = f.cold();
    assert.equal(f.call(11151, { floor_id: 1001 }).res, 0); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.session.player), legacy); assert.deepEqual(snapshot(f.cold()), legacy);
    assert.equal(f.db.get<{data:string}>('SELECT data FROM role_module WHERE rid=? AND module=?',f.p.rid,'mingzhao')!.data,raw);
  });
}

test('valid partial teams can be saved, but a missing second team cannot start combat', t => {
  const f = fixture(t), list = [{ type: 46, pos_list: [{ pos: 6, id: 1 }] }];
  assert.equal(f.call(11156, { list }).res, 1); assert.deepEqual(f.call(11157).list, list);
  assert.equal(f.call(11151, { floor_id: 1001 }).res, 0); assert.equal(getMingzhaoSave(f.cold()).fightTimes, 2);
});

test('all purchase tiers charge configured wallet gold exactly once and stop at the daily cap', t => {
  const f = fixture(t), before = getByLabel(f.p, 'gold');
  for (const [i, cost] of [50, 100, 200].entries()) {
    const value = f.call(11153); assert.equal(value.res, 1); assert.equal(value.buy_times, 2 - i); assert.equal(value.fight_times, 3 + i);
    assert.equal(getByLabel(f.cold(), 'gold'), before - [50, 150, 350][i]);
  }
  const full = snapshot(f.p); assert.equal(f.call(11153).res, 0); assert.deepEqual(snapshot(f.p), full);
});

test('free order reward is durable before acknowledgement, rolls back both resources and claim, and rejects replay', t => {
  const f = fixture(t), before = snapshot(f.p), write = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { write(...args); throw Error('partial order grant'); };
  assert.equal(f.call(20922, { exp: 0 }).res, 0); assert.equal(f.packets.length, 1); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
  f.repo.saveModule = write; f.onSend((cmd, value) => { if (cmd === 20922 && value.res === 1) assert.deepEqual(snapshot(f.cold()), snapshot(f.p)); });
  assert.equal(f.call(20922, { exp: 0 }).res, 1); assert.ok(f.packets.some(p => p.cmd === 20921));
  assert.equal(getByLabel(f.cold(), 'nether_fruit'), 300); const claimed = snapshot(f.p);
  assert.equal(f.call(20922, { exp: 0 }).res, 0); assert.deepEqual(snapshot(f.p), claimed);
});

test('malformed or partly valid order rewards never consume a claim or partially grant', t => {
  for (const raw of [{}, { '0': { type: 'gain', label: 'item', base_id: 88, num: -1 } },
    { '0': { type: 'gain', label: 'item', base_id: 88, num: 1.5 } },
    { '0': { type: 'gain', label: 'item', base_id: 999999999, num: 1 } },
    { '0': { type: 'gain', label: 'item', base_id: 88, num: 300 }, '1': { base_id: 88, num: 1 } }]) {
    const f = fixture(t), before = snapshot(f.p), adapter = Object.create(data);
    adapter.records = (table: string, sheet: string) => data.records<any>(table, sheet).map(row => table === 'rune_order_data' && sheet === 'order_award' && row.value === 0 ? { ...row, award: raw } : row);
    f.world.deps.data = adapter; assert.equal(f.call(20922, { exp: 0 }).res, 0);
    assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
  }
});

test('Shanghai boundaries use the world clock; backwards clock cannot refill daily purchases or attempts', t => {
  const f = fixture(t), sunday = Date.parse('2026-10-25T23:59:59+08:00') / 1000, monday = sunday + 1;
  assert.equal(dayKeyOf(sunday), '2026-10-25'); assert.equal(dayKeyOf(monday), '2026-10-26'); assert.equal(weekStartOf(monday), monday); assert.equal(weekDayOf(monday), 1);
  f.world.now = () => sunday; f.call(11150); assert.equal(f.call(11153).res, 1);
  const s = getMingzhaoSave(f.p); s.fightTimes = 0; s.score = 9; s.floors['1001'] = 1; f.p.markDirty('mingzhao'); f.p.flush(true);
  f.world.now = () => monday; const reset = f.call(11150); assert.equal(reset.fight_times, 2); assert.equal(reset.buy_times, 3); assert.equal(reset.week_score, 0);
  assert.equal(getMingzhaoSave(f.cold()).weekStart, monday); assert.deepEqual(getMingzhaoSave(f.cold()).teams, teams());
  assert.equal(f.call(11153).res, 1); const before = snapshot(f.p); f.world.now = () => sunday;
  f.call(11150); assert.deepEqual(snapshot(f.p), before);
});

test('low-level requests cannot buy locked attempts or receive the zero-experience order gift', t => {
  const f = fixture(t); f.p.updateRole({ lev: 174 }); const before = snapshot(f.p);
  assert.equal(f.call(11153).res, 0); assert.equal(f.call(20922, { exp: 0 }).res, 0); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
});

for (const command of ['entry', 11150, 11152, 20920] as const) test(`initial ${command} persists before response and failed initial writes leave no phantom save`, t => {
  const f = fixture(t), a = f.repo.findOrCreateAccount({ account: 'mz-fresh-' + command, zoneId: 1 });
  const fresh = new Player(f.repo, f.repo.createRole({ accountId: a.id, zoneId: 1, name: 'Fresh', lev: 220, career: 0, sex: 1, realm: 0, gold: 0 }));
  f.session.player = fresh; const write = f.repo.saveModule.bind(f.repo);
  const run = () => { f.packets.length = 0; return command === 'entry' ? f.module.onEnter({ cmd: 0, data: {}, session: f.session, world: f.world } as never) : f.call(command, command === 11152 ? { floor_id: 1001 } : {}); };
  f.repo.saveModule = (...args) => { write(...args); throw Error('initial persistence failure'); };
  assert.doesNotThrow(run); assert.equal(f.repo.loadModule(fresh.rid, 'mingzhao', null), null); assert.equal(fresh.read('mingzhao'), undefined);
  if (command === 11152) assert.equal(f.packets.findLast(p => p.cmd === 11152).data.res, 0); else assert.deepEqual(f.packets, []);
  f.repo.saveModule = write; f.onSend(() => assert.ok(f.repo.loadModule(fresh.rid, 'mingzhao', null))); run();
  assert.ok(fresh.read('mingzhao')); assert.deepEqual(f.repo.loadModule(fresh.rid, 'mingzhao', null), fresh.read('mingzhao'));
});

test('weekly and daily rollover failure preserves old score, attempts, teams and date before retry', t => {
  const f = fixture(t), before = snapshot(f.p), s = getMingzhaoSave(f.p), write = f.repo.saveModule.bind(f.repo);
  f.world.now = () => s.weekStart + 8 * 86400;
  f.repo.saveModule = (...args) => { write(...args); throw Error('rollover failure'); };
  assert.equal(f.call(11150), undefined); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
  f.repo.saveModule = write; assert.equal(f.call(11150).fight_times, 2); assert.deepEqual(getMingzhaoSave(f.cold()).teams, teams());
});

test('rank query never initializes absent progress or ranks a stale previous week', t => {
  const f = fixture(t), s = getMingzhaoSave(f.p); s.score = 12; s.scoreTime = f.world.now(); f.p.markDirty('mingzhao'); f.p.flush(true);
  assert.equal(f.call(11154).my_score, 12); const before = snapshot(f.p);
  f.world.now = () => s.weekStart + 8 * 86400; assert.equal(f.call(11154).rank_list.length, 0); assert.equal(f.call(11154).my_score, 0);
  assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
});
const snapshot = (p: Player) => structuredClone({ role: p.row, save: p.read('mingzhao'), wallet: getWallet(p), bag: getBag(p) });

test('genuine defeat retains every attempt, score and progress, with two loss records and no award', t => {
  const f = fixture(t, 1), before = snapshot(f.p), result = f.call(11151, { floor_id: 1024 });
  assert.equal(result.res, 1); assert.equal(result.is_all_win, 0); assert.equal(result.index_list.length, 2);
  assert.equal(getMingzhaoSave(f.p).fightTimes, before.save.fightTimes);
  assert.equal(result.score, 0); assert.deepEqual(result.award, []);
  const lastBattle = getMingzhaoSave(f.p).lastBattle;
  assert.equal(lastBattle?.floorId, 1024); assert.equal(lastBattle?.records.length, 2);
  assert.deepEqual(snapshot(f.p), { ...before, save: { ...before.save, lastBattle } });
  assert.deepEqual(snapshot(f.cold()), snapshot(f.p));
});

test('both real battles use their own saved six-hero team and do not overwrite main formation', t => {
  const f = fixture(t), before = structuredClone(f.p.read('formation')), result = f.call(11151, { floor_id: 1001 });
  assert.equal(result.res, 1); assert.equal(result.index_list.length, 2);
  for (let i = 0; i < 2; i++) assert.deepEqual(result.index_list[i].hero_stat.filter((h: any) => h.group === 1 && h.id > 0).map((h: any) => h.id), teams()[i].pos_list.map(p => p.id));
  assert.deepEqual(f.p.read('formation'), before);
});

for (const [name, cmd, args] of [
  ['team save', 11156, { list: teams().map(t => ({ ...t, pos_list: [...t.pos_list].reverse() })) }],
  ['attempt purchase', 11153, {}],
  ['real clear', 11151, { floor_id: 1001 }],
] as const) {
  test(`${name} is durable before acknowledgement and restores partial writes on failure`, t => {
    const f = fixture(t), before = snapshot(f.p), write = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (...args) => { write(...args); writes++; throw Error('partial mingzhao persistence'); };
    assert.doesNotThrow(() => f.call(cmd, args)); assert.ok(writes > 0, 'must save immediately');
    assert.equal(f.packets.findLast(p => p.cmd === cmd)?.data.res, 0);
    assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
    assert.equal(f.packets.length, 1); f.repo.saveModule = write;
    f.onSend((sent, value) => { if (sent === cmd && value.res === 1) assert.deepEqual(snapshot(f.cold()), snapshot(f.p)); });
    assert.equal(f.call(cmd, args).res, 1); assert.deepEqual(snapshot(f.cold()), snapshot(f.p));
  });
}
