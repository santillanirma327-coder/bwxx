import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { MingzhaoModule, getMingzhaoSave } from '../src/game/modules/mingzhao.ts';
import { dayKeyOf, weekStartOf } from '../src/game/services/mingzhaoRules.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { assertMingzhaoScoreState } from '../src/game/services/mingzhaoScoreStateValidation.ts';

function fixture(t: any, quotas = { fightTimes: 2, buyTimes: 3 }) {
  const db = new Db(':memory:'); t.after(() => db.close()); const repo = new Repo(db), data = new GameData('data/config');
  const base = data.sheet<any>('dungeon_rune_data', 'baseCfg'); base.fight_times.val = quotas.fightTimes; base.buy_times.val = quotas.buyTimes;
  const a = repo.findOrCreateAccount({ account: 'mingzhao-quota', zoneId: 1 });
  const row = repo.createRole({ accountId: a.id, zoneId: 1, name: '次数来源', lev: 330, career: 0, sex: 1, realm: 0, gold: 0 });
  let now = 1793883000, p = new Player(repo, row, () => now); const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now,
    log: { info() {}, warn() {}, error() {} }, invalidateRank() {}, getOnline: () => session };
  const session: any = { get player() { return p; }, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  new MingzhaoModule().register({ on: (cmd, action) => handlers.set(cmd, action) });
  p.set('wallet', { res: { '-3': 600 } }); p.set('bag', { items: [], next_id: 1 });
  const s = getMingzhaoSave(p); Object.assign(s, { weekStart: weekStartOf(now), dayKey: dayKeyOf(now), ...quotas });
  p.markDirty('mingzhao'); assert.ok(p.flush(true));
  const call = (cmd = 11153) => { packets.length = 0; handlers.get(cmd)({ cmd, data: {}, session, world }); return packets.findLast(v => v.cmd === cmd)?.data; };
  return { db, repo, world, session, packets, call, good: structuredClone(s), get p() { return p; }, setNow(value: number) { now = value; },
    cold() { p = new Player(repo, repo.getRole(row.rid)!, () => now); },
    write(value: unknown) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify(value), row.rid, 'mingzhao'); },
    sql() { return db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module', row.rid); } };
}
const invalid = [
  { fightTimes: '2' }, { fightTimes: null }, { fightTimes: -2 }, { fightTimes: 1.5 }, { fightTimes: 6 }, { fightTimes: 256 },
  { buyTimes: '3' }, { buyTimes: null }, { buyTimes: -2 }, { buyTimes: 1.5 }, { buyTimes: 4 }, { buyTimes: 256 },
  { dayKey: 'bad' }, { dayKey: '2026-02-30' }, { dayKey: 20261105 }, { dayKey: null }, { dayKey: [] },
];
for (const source of ['warm', 'cold', 'pending']) for (const bad of invalid)
  test(`quota rejects ${source}/${JSON.stringify(bad)} before charging or normalizing`, t => {
    const f = fixture(t); if (source === 'pending') f.p.set('mingzhao', { ...f.good, ...bad });
    else { f.write({ ...f.good, ...bad }); if (source === 'cold') f.cold(); }
    const before = f.sql(), pending = structuredClone(f.p.read('mingzhao'));
    assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); assert.deepEqual(f.p.read('mingzhao'), pending);
    assert.ok(!f.packets.some(v => [11150,17021].includes(v.cmd))); f.p.set('unrelated', { keep: 7 });
    assert.equal(f.p.saveAll(), false); assert.deepEqual(f.sql(), before);
  });

for (const source of ['warm', 'pending']) for (const changed of ['date', 'buys', 'attempts'])
  test(`older ${source} ${changed} evidence cannot replenish today's quota`, t => {
    const f = fixture(t), next = changed === 'date' ? { ...f.good, dayKey: '2026-11-06' }
      : changed === 'buys' ? { ...f.good, buyTimes: 1 } : { ...f.good, fightTimes: 1 };
    f.write(next); if (source === 'pending') f.p.set('mingzhao', structuredClone(f.good)); const before = f.sql();
    assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); assert.equal(f.p.saveAll(), false); assert.deepEqual(f.sql(), before);
  });

test('three original price tiers persist exact quota and the fourth cannot debit again', t => {
  const f = fixture(t); for (const [index, gold] of [550,450,250].entries()) {
    const r = f.call(); assert.equal(r.res, 1); assert.equal(r.fight_times, 3 + index); assert.equal(r.buy_times, 2 - index);
    const saved = f.repo.loadModule<any>(f.p.rid, 'mingzhao', null); assert.equal(saved.fightTimes, 3 + index); assert.equal(saved.buyTimes, 2 - index);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', null).res['-3'], gold);
  }
  const before = f.sql(); assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); f.cold(); assert.equal(f.call().res, 0);
});

test('Shanghai midnight resets once and clock rollback never replenishes quotas', t => {
  const f = fixture(t); assert.equal(f.call().res, 1); const next = Date.parse('2026-11-06T00:00:00+08:00') / 1000;
  f.setNow(next); assert.equal(f.call(11150).fight_times, 2); assert.equal(f.call().buy_times, 2); const before = f.sql();
  f.setNow(next - 1); assert.equal(f.call(11150).fight_times, 3); assert.deepEqual(f.sql(), before);
});

test('partial quota SQL failure rolls back payment and counters then retry charges once', t => {
  const f = fixture(t), before = f.sql(), write = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { write(...args); if (args[1] === 'mingzhao') throw Error('quota-partial'); };
  assert.equal(f.call().res, 0); assert.deepEqual(f.sql(), before); f.repo.saveModule = write;
  assert.equal(f.call().res, 1); assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', null).res['-3'], 550);
});

for (const source of ['warm','cold','pending']) for (const cmd of [10006,10007])
  test(`bad quota blocks binding and takeover ${source}/${cmd} and repair permits retry`, async t => {
    const f = fixture(t), world = new World(f.world.deps), packets: any[] = [], handlers = new Map<number, any>();
    const session = new Session({ id: 'quota-new', close() {} } as any, { sendFrame() {} } as any, world);
    session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
    const old = new Session({ id: 'quota-old', close() {} } as any, { sendFrame() {} } as any, world);
    if (source !== 'cold') { old.player = f.p; old.account = session.account; world.addSession(old); world.addOnline(old); }
    if (source === 'pending') f.p.set('mingzhao', { ...f.good, fightTimes: '2' }); else f.write({ ...f.good, fightTimes: '2' });
    const before = f.sql(); new LoginModule().register({ on: (id, action) => handlers.set(id, action) });
    const ctx = { cmd, data: { rid: f.p.rid }, world, session, reply: (_cmd: number, data: any) => packets.push(data) };
    await handlers.get(cmd)(ctx); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /冥沼次数存档异常/);
    assert.equal(session.player, null); assert.equal(world.getOnline(f.p.rid), source === 'cold' ? undefined : old); assert.deepEqual(f.sql(), before);
    if (source === 'pending') f.p.set('mingzhao', structuredClone(f.good)); else f.write(f.good);
    await handlers.get(cmd)(ctx); assert.equal(packets.at(-1).code, 1); assert.equal(world.getOnline(f.p.rid), session);
  });

for (const legacy of [{}, { dayKey: '', fightTimes: -1, buyTimes: -1 }])
  test(`missing old quotas and original initialization sentinel remain playable ${JSON.stringify(legacy)}`, t => {
    const f = fixture(t); f.write({ ...legacy, metadata: { keep: 7 } }); f.cold();
    const r = f.call(11150); assert.equal(r.fight_times, 2); assert.equal(r.buy_times, 3);
    assert.equal(f.call().fight_times, 3); assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'mingzhao', null).metadata, { keep: 7 });
  });

test('quota maxima follow actual world configuration and score readers retain the full save guard', t => {
  const f = fixture(t, { fightTimes: 4, buyTimes: 5 }); assert.equal(f.call().fight_times, 5);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'mingzhao', null).buyTimes, 4);
  for (const read of [() => getMingzhaoSave(f.p), () => assertMingzhaoScoreState(f.p)]) {
    read(); assert.throws(() => f.repo.saveModule(f.p.rid, 'mingzhao', { ...f.p.read<any>('mingzhao'), buyTimes: 6 }), /冥沼次数存档异常/);
    assert.throws(() => f.repo.saveModule(f.p.rid, 'mingzhao', { ...f.p.read<any>('mingzhao'), score: 'bad' }), /冥沼积分存档异常/);
  }
});
