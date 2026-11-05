import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { ShopModule } from '../src/game/modules/shop.ts';
import { MingzhaoModule, getMingzhaoSave, addWeekScore } from '../src/game/modules/mingzhao.ts';
import { weekStartOf } from '../src/game/services/mingzhaoRules.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { World } from '../src/game/world.ts';
import { Session } from '../src/game/session.ts';
import { LoginModule } from '../src/game/modules/login.ts';
import { assertMingzhaoScoreState } from '../src/game/services/mingzhaoScoreStateValidation.ts';
import { settleMingzhaoRanking, readMingzhaoRanking } from '../src/game/services/mingzhaoRanking.ts';

function fixture(t: any) {
  const db = new Db(':memory:'); t.after(() => db.close()); const repo = new Repo(db), data = new GameData('data/config');
  const a = repo.findOrCreateAccount({ account: 'mingzhao-score', zoneId: 1 });
  const row = repo.createRole({ accountId: a.id, zoneId: 1, name: '积分来源', lev: 330, career: 0, sex: 1, realm: 0, gold: 0 });
  let now = 1793883000, p = new Player(repo, row, () => now); const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now,
    log: { info() {}, warn() {}, error() {} }, invalidateRank() {}, getOnline: () => session };
  const session: any = { get player() { return p; }, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  const reg: any = { on: (cmd: number, action: any) => handlers.set(cmd, action) };
  new ShopModule().register(reg); new MingzhaoModule().register(reg);
  p.set('wallet', { res: { [RES_ATTR.nether_fruit]: 6000 } }); p.set('bag', { items: [], next_id: 1 });
  const s = getMingzhaoSave(p); s.weekStart = weekStartOf(now); s.score = 30000; p.markDirty('mingzhao');
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(v => v.cmd === cmd)?.data; };
  call(12100, { type: 1701 }); assert.ok(p.flush(true)); const good = structuredClone(s);
  return { db, repo, world, session, packets, call, good, get p() { return p; }, setNow(value: number) { now = value; },
    cold() { p = new Player(repo, repo.getRole(row.rid)!, () => now); },
    write(value: unknown, raw = false) { db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw ? value as string : JSON.stringify(value), row.rid, 'mingzhao'); },
    sql() { return db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module', row.rid); } };
}
const invalid: [string, unknown, boolean?][] = [
  ['JSON', '{broken', true], ['null', null], ['array', []], ['scalar', 'bad'],
  ...['score', 'weekStart'].flatMap(key => [['string', '30000'], ['negative', -1], ['fraction', 1.5], ['overflow', 0x80000000]]
    .map(([label, value]) => [key + '-' + label, { [key]: value }] as [string, unknown])),
];
for (const source of ['warm', 'cold', 'pending']) for (const [name, value, raw] of invalid) {
  if (source === 'pending' && raw) continue;
  test(`Mingzhao score source ${source}/${name} cannot qualify purchases or overwrite evidence`, t => {
    const f = fixture(t), bad = value && typeof value === 'object' && !Array.isArray(value) ? { ...f.good, ...value } : value;
    if (source === 'pending') f.p.set('mingzhao', bad); else { f.write(bad, raw); if (source === 'cold') f.cold(); }
    const before = f.sql(), pending = structuredClone(f.p.read('mingzhao'));
    assert.equal(f.call(12100, { type: 1701 }).goods.find((g: any) => g.id === 1701009).check_cond, 0);
    assert.equal(f.call(12101, { type: 1701, id: 1701009, num: 1 }).today_buy_count, 0);
    assert.ok(!f.packets.some(v => v.cmd === 17021)); assert.deepEqual(f.sql(), before);
    assert.throws(() => getMingzhaoSave(f.p), /冥沼积分存档异常/);
    assert.deepEqual(f.p.read('mingzhao'), pending);
    // An absent cold cache alone need not fail unrelated writes; a later default
    // must still be unable to overwrite the unreadable durable source.
    if (pending === undefined) f.p.set('mingzhao', structuredClone(f.good));
    f.p.set('unrelated', { marker: true });
    assert.equal(f.p.saveAll(), false); assert.deepEqual(f.sql(), before);
  });
}
for (const source of ['warm', 'pending']) for (const changed of ['week', 'score'])
  test(`Mingzhao ${changed} ahead of ${source} cannot be erased by old cached evidence`, t => {
    const f = fixture(t), next = changed === 'week' ? { ...f.good, weekStart: f.good.weekStart + 604800, score: 0 } : { ...f.good, score: 40000 };
    f.write(next); if (source === 'pending') f.p.set('mingzhao', structuredClone(f.good)); const before = f.sql();
    assert.equal(f.call(12100, { type: 1701 }).goods.find((g: any) => g.id === 1701009).check_cond, 0);
    assert.throws(() => getMingzhaoSave(f.p), /冥沼积分存档异常/); assert.equal(f.p.saveAll(), false); assert.deepEqual(f.sql(), before);
  });

test('legitimate pending score and Shanghai weekly reset preserve permanent clears and metadata', t => {
  const f = fixture(t); f.p.set('mingzhao', { ...f.good, floors: { '1001': 1 }, metadata: { keep: 7 } }); assert.ok(f.p.flush(true));
  f.p.commitMutation(() => addWeekScore(f.p, 10000)); assert.equal(getMingzhaoSave(f.p).score, 40000);
  f.setNow(f.good.weekStart + 604800); assert.equal(f.call(11150).week_score, 0);
  const saved = f.repo.loadModule<any>(f.p.rid, 'mingzhao', null); assert.deepEqual(saved.floors, { '1001': 1 }); assert.deepEqual(saved.metadata, { keep: 7 });
  assert.equal(saved.weekStart, f.good.weekStart + 604800);
});

test('score overflow inside a mutation rolls back and maximum native int32 remains legal', t => {
  const f = fixture(t); f.p.set('mingzhao', { ...f.good, score: 0x7fffffff }); assert.ok(f.p.flush(true)); const before = f.sql();
  assert.throws(() => f.p.commitMutation(() => addWeekScore(f.p, 1)), /冥沼积分存档异常/);
  assert.equal(getMingzhaoSave(f.p).score, 0x7fffffff); assert.deepEqual(f.sql(), before);
});

test('partial SQL score write rolls back and retry grants exactly one eligible purchase', t => {
  const f = fixture(t), transaction = f.repo.transaction.bind(f.repo), before = f.sql();
  f.repo.transaction = action => transaction(() => { action(); throw Error('score-sql-failure'); });
  assert.equal(f.call(12101, { type: 1701, id: 1701009, num: 1 }).today_buy_count, 0); assert.deepEqual(f.sql(), before);
  f.repo.transaction = transaction; assert.equal(f.call(12101, { type: 1701, id: 1701009, num: 1 }).today_buy_count, 1);
  assert.equal(f.repo.loadModule<any>(f.p.rid, 'wallet', null).res[RES_ATTR.nether_fruit], 4500);
});

for (const source of ['warm', 'cold', 'pending']) for (const cmd of [10006,10007])
  test(`bad score refuses role binding and takeover before side effects ${source}/${cmd}`, async t => {
    const f = fixture(t), world = new World(f.world.deps), packets: any[] = [], handlers = new Map<number, any>();
    const session = new Session({ id: 'score-new', close() {} } as any, { sendFrame() {} } as any, world);
    session.account = f.repo.getAccountById(f.p.row.account_id)!; session.state = 1; world.addSession(session);
    const old = new Session({ id: 'score-old', close() {} } as any, { sendFrame() {} } as any, world);
    if (source !== 'cold') { old.player = f.p; old.account = session.account; world.addSession(old); world.addOnline(old); }
    if (source === 'pending') f.p.set('mingzhao', { ...f.good, score: '30000' }); else f.write({ ...f.good, score: '30000' });
    const before = f.sql(); new LoginModule().register({ on: (id, action) => handlers.set(id, action) });
    const ctx = { cmd, data: { rid: f.p.rid }, session, world, reply: (_cmd: number, data: any) => packets.push(data) };
    await handlers.get(cmd)(ctx); assert.equal(packets.at(-1).code, 0); assert.match(packets.at(-1).msg, /冥沼积分存档异常/);
    assert.equal(session.player, null); assert.equal(world.getOnline(f.p.rid), source === 'cold' ? undefined : old); assert.deepEqual(f.sql(), before);
    if (source === 'pending') f.p.set('mingzhao', structuredClone(f.good)); else f.write(f.good);
    await handlers.get(cmd)(ctx); assert.equal(packets.at(-1).code, 1); assert.equal(world.getOnline(f.p.rid), session);
  });

test('missing and legacy optional score state stays read-only until a genuine module entry', t => {
  const f = fixture(t); f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'mingzhao'); f.cold();
  const before = f.sql(); assertMingzhaoScoreState(f.p); assert.deepEqual(f.sql(), before); assert.equal(f.p.read('mingzhao'), undefined);
  f.p.set('mingzhao', { metadata: { keep: 7 } }); assert.ok(f.p.flush(true)); const old = f.sql(); assertMingzhaoScoreState(f.p); assert.deepEqual(f.sql(), old);
  assert.equal(f.call(11150).week_score, 0); assert.deepEqual(f.repo.loadModule<any>(f.p.rid, 'mingzhao', null).metadata, { keep: 7 });
});

test('corrupt SQL behind an online score cannot enter refreshed Mingzhao ranking', t => {
  const f = fixture(t); f.p.set('mingzhao', { ...f.good, scoreTime: f.world.now() - 1 }); assert.ok(f.p.flush(true));
  settleMingzhaoRanking(f.world, true); assert.equal(readMingzhaoRanking(f.world)!.entries.length, 1);
  f.write({ ...f.good, score: '30000' }); const before = f.sql();
  settleMingzhaoRanking(f.world, true); assert.deepEqual(readMingzhaoRanking(f.world)!.entries, []); assert.deepEqual(f.sql(), before);
});
