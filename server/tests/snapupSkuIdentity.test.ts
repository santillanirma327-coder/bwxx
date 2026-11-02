import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RechargeModule } from '../src/game/modules/recharge.ts';
import { WelfareModule } from '../src/game/modules/welfare.ts';
import { ActivityCommonModule } from '../src/game/modules/activity/common.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
function fixture(day = 10, lev = 220) {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config'); let now = Date.parse('2026-11-02T12:00:00+08:00') / 1000;
  const a = repo.findOrCreateAccount({ account: 'snapup-sku', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'SnapSku', lev, career: 1, sex: 1, realm: 1, gold: 0 }));
  p.set('wallet', { res: {'-3': 100000} }); p.set('bag', { next_id: 1000, items: [] });
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo, config: { zoneId: 1, publicHost: '127.0.0.1', openTime: now - (day - 1) * 86400 } }, now: () => now, log: { info() {}, warn() {}, error() {} } };
  const session: any = { player: p, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  for (const module of [new WelfareModule(), new RechargeModule(), new ActivityCommonModule()]) module.register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  const invoke = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session }); return packets.find(v => v.cmd === cmd)?.data; };
  new WelfareModule().onEnter({cmd: 0, data: {}, session, world} as any); invoke(30101); invoke(30105); invoke(12301); p.flush(true);
  const buy = (id: number) => invoke(12302, { type: 0, reward_id: id });
  const many = (id: number, quantity: number) => {
    packets.length = 0; const txSession = Object.create(session);
    txSession.send = (cmd: number, value: any) => p.afterCommit(() => session.send(cmd, value));
    return p.commitMutation(() => new RechargeModule().deliverProduct({ world, session: txSession } as any, id, quantity));
  };
  const state = () => ({ row: structuredClone(p.row), role: repo.getRole(p.rid), sql: db.all('SELECT * FROM role_module ORDER BY module'), dirty: p.dirtyCount });
  return { db, repo, data, p, world, buy, state, packets, many, invoke, session, setNow: (date: string) => { now = Date.parse(date) / 1000; } };
}
for (const [sku, rowId] of [[44, 100004], [46, 100006], [211, 100020]]) test(`same-price snapup SKU ${sku} delivers its exact configured row ${rowId}`, () => {
  const f = fixture(); try {
    const row = f.data.record<any>('activity_gift_snap_up_data', '2', rowId)!;
    const expected = Object.values<any>(row.award).map(d => ({ base_id: d.base_id, num: d.num })).sort((a, b) => a.base_id - b.base_id);
    assert.equal(f.buy(sku).res, 1);
    const got = f.packets.find(v => v.cmd === 17021)?.data.list;
    assert.deepEqual([...got].sort((a, b) => a.base_id - b.base_id), expected);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'welfare', null).giftBought[String(sku)], 1);
    assert.deepEqual(f.packets.find(v => v.cmd === 19027)?.data, { activity_id: 5, shop_id: sku, num: 1 });
    assert.deepEqual(Object.keys(f.repo.loadModule<any>(f.p.rid, 'welfare', null).giftBought), [String(sku)]);
    assert.equal(f.p.dirtyCount, 0);
  } finally { f.db.close(); }
});
for (const [day, rowId] of [[150, 100011], [180, 100013], [250, 100015]]) test(`snapup recurring SKU201 resolves active server-day ${day} reward variant`, () => {
  const f = fixture(day); try {
    const expected = Object.values<any>(f.data.record<any>('activity_gift_snap_up_data', '2', rowId)!.award).map(d => ({ base_id: d.base_id, num: d.num })).sort((a, b) => a.base_id - b.base_id);
    assert.equal(f.buy(201).res, 1); assert.deepEqual([...f.packets.find(v => v.cmd === 17021)?.data.list].sort((a, b) => a.base_id - b.base_id), expected);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'welfare', null).giftBought['201'], 1); assert.equal(f.repo.loadModule<any>(f.p.rid, 'welfare', null).giftBought['49'], undefined);
  } finally { f.db.close(); }
});
for (const [day, lev, sku] of [[1, 220, 46], [10, 94, 46], [150, 124, 201]]) test(`snapup rejects out-of-band or under-level SKU${sku} day${day} level${lev} before cash/VIP/rewards`, () => {
  const f = fixture(day, lev); try {
    const before = f.state(); assert.equal(f.buy(sku).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets.map(v => v.cmd), [12302]);
  } finally { f.db.close(); }
});
for (const award of [{}, { 0: { type: 'gain', label: 'item', base_id: 1000080, num: -1 } }]) test(`snapup malformed reward ${JSON.stringify(award)} cannot charge`, () => {
  const f = fixture(); try {
    f.data.record<any>('activity_gift_snap_up_data', '2', 100006)!.award = award;
    const before = f.state(); assert.equal(f.buy(46).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets.map(v => v.cmd), [12302]);
  } finally { f.db.close(); }
});
test('snapup refuses an unknown opening anchor instead of selecting an invented reward variant', () => {
  const f = fixture(); try {
    f.world.deps.config.openTime = 0; const before = f.state(); assert.equal(f.buy(201).res, 0); assert.deepEqual(f.state(), before);
  } finally { f.db.close(); }
});
test('snapup exact SKU delivery and cash history roll back on real partial SQL failure, then retry once', () => {
  const f = fixture(); try {
    const before = f.state(), save = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (...args) => { save(...args); if (++writes === 2) throw Error('snapup-after-two-sql'); };
    assert.equal(f.buy(46).res, 0); assert.equal(writes, 2); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets.map(v => v.cmd), [12302]);
    f.repo.saveModule = save; assert.equal(f.buy(46).res, 1);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'welfare', null).giftBought['46'], 1); assert.equal(f.repo.loadModule<any>(f.p.rid, 'recharge', null)?.total_yuan ?? 0, 0);
  } finally { f.db.close(); }
});
test('configured snapup weekly quota rejects the third SKU46 without cash, VIP, metadata or popup changes', () => {
  const f = fixture(); try {
    assert.equal(f.buy(46).res, 1); assert.equal(f.buy(46).res, 1); const before = f.state();
    assert.equal(f.buy(46).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets.map(v => v.cmd), [12302]);
  } finally { f.db.close(); }
});
test('snapup batch purchase validates the whole quota before any payment and advances each exact unit once', () => {
  const f = fixture(); try {
    const before = f.state(); assert.throws(() => f.many(46, 3), /本周购买上限/); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets, []);
    assert.equal(f.many(46, 2), true); assert.equal(f.repo.loadModule<any>(f.p.rid, 'recharge', null)?.total_yuan ?? 0, 0);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'welfare', null).giftBought['46'], 2);
    assert.deepEqual(f.packets.filter(v => v.cmd === 19027).map(v => v.data.num), [1, 2]);
  } finally { f.db.close(); }
});
test('snapup quotas reset at Shanghai Monday midnight, retain other gifts and never reset backwards', () => {
  const f = fixture(); try {
    f.p.read<any>('welfare').giftBought['11'] = 7; f.p.markDirty('welfare'); f.p.flush(true);
    f.setNow('2026-11-08T23:59:59+08:00'); assert.equal(f.buy(46).res, 1); assert.equal(f.buy(46).res, 1); assert.equal(f.buy(46).res, 0);
    f.setNow('2026-11-09T00:00:00+08:00'); assert.equal(f.buy(46).res, 1);
    const save = f.repo.loadModule<any>(f.p.rid, 'welfare', null); assert.equal(save.giftBought['46'], 1); assert.equal(save.giftBought['11'], 7); assert.equal(save.snapupWeek, Date.parse('2026-11-09T00:00:00+08:00') / 1000);
    assert.deepEqual(new Player(f.repo, f.p.row).read('welfare'), f.p.read('welfare'));
    const before = f.state(); f.setNow('2026-11-08T23:59:59+08:00'); assert.equal(f.buy(46).res, 0); assert.deepEqual(f.state(), before);
  } finally { f.db.close(); }
});
test('undated legacy snapup counts retain their first observed week and reset next Monday', () => {
  const f = fixture(); try {
    const save = f.p.read<any>('welfare'); delete save.snapupWeek; save.giftBought['46'] = 2; save.giftBought['11'] = 7; f.p.markDirty('welfare'); f.p.flush(true);
    const before = f.state(); assert.equal(f.buy(46).res, 0); assert.deepEqual(f.state(), before);
    new WelfareModule().onEnter({cmd: 0, data: {}, session: f.session, world: f.world} as any); assert.equal(f.repo.loadModule<any>(f.p.rid, 'welfare', null).snapupWeek, Date.parse('2026-11-02T00:00:00+08:00') / 1000); assert.equal(f.p.read<any>('welfare').giftBought['46'], 2);
    f.setNow('2026-11-09T00:00:00+08:00'); assert.equal(f.buy(46).res, 1); assert.equal(f.p.read<any>('welfare').giftBought['46'], 1); assert.equal(f.p.read<any>('welfare').giftBought['11'], 7);
  } finally { f.db.close(); }
});
test('failed cross-week snapup charge restores the previous week/counts and retry uses one new quota', () => {
  const f = fixture(); try {
    assert.equal(f.buy(46).res, 1); assert.equal(f.buy(46).res, 1); const before = f.state();
    f.setNow('2026-11-09T00:00:00+08:00'); const save = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (...args) => { save(...args); if (++writes === 2) throw Error('snapup-week-reset-partial-sql'); };
    assert.equal(f.buy(46).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets.map(v => v.cmd), [12302]);
    f.repo.saveModule = save; assert.equal(f.buy(46).res, 1); assert.equal(f.p.read<any>('welfare').giftBought['46'], 1); assert.equal(f.p.read<any>('recharge')?.total_yuan ?? 0, 0);
  } finally { f.db.close(); }
});
test('snapup query creates no missing welfare and does not submit unrelated pending', () => {
  const f = fixture(); try {
    f.db.run('DELETE FROM role_module WHERE rid=? AND module=?', f.p.rid, 'welfare');
    const fresh = new Player(f.repo, f.p.row); f.session.player = fresh; fresh.set('unrelated', { keep: 1 }); const rows = f.db.all('SELECT * FROM role_module ORDER BY module');
    const panel = f.invoke(19026, { activity_id: 5 }); assert.ok(panel.buy_list.some(r => r.shop_id === 46 && r.num === 0));
    assert.equal(fresh.read('welfare'), undefined); assert.equal(fresh.dirtyCount, 1); assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), rows);
  } finally { f.db.close(); }
});
test('snapup query displays next-week zero quota without changing previous-week SQL or pending', () => {
  const f = fixture(); try {
    assert.equal(f.buy(46).res, 1); assert.equal(f.buy(46).res, 1); f.setNow('2026-11-09T00:00:00+08:00'); const before = f.state();
    const panel = f.invoke(19026, { activity_id: 5 }); assert.equal(panel.buy_list.find(r => r.shop_id === 46).num, 0); assert.equal(panel.start_time, Date.parse('2026-11-09T00:00:00+08:00') / 1000); assert.deepEqual(f.state(), before);
  } finally { f.db.close(); }
});
for (const raw of ['{broken', 'null', '[]']) test(`snapup query and charge preserve corrupt durable welfare ${raw} behind normal cache`, () => {
  const f = fixture(); try {
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, 'welfare'); const before = f.state();
    assert.deepEqual(f.invoke(19026, { activity_id: 5 }).buy_list, []); assert.deepEqual(f.state(), before);
    assert.equal(f.buy(46).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets.map(v => v.cmd), [12302]);
  } finally { f.db.close(); }
});
for (const count of [-1, '2']) test(`malformed snapup count ${JSON.stringify(count)} cannot become a free next-week quota`, () => {
  const f = fixture(); try {
    f.p.read<any>('welfare').giftBought['46'] = count; f.p.markDirty('welfare'); f.p.flush(true); f.setNow('2026-11-09T00:00:00+08:00'); const before = f.state();
    assert.deepEqual(f.invoke(19026, { activity_id: 5 }).buy_list, []); assert.equal(f.buy(46).res, 0); assert.deepEqual(f.state(), before);
    f.invoke(30101); assert.deepEqual(f.state(), before);
  } finally { f.db.close(); }
});
test('snapup query loads cold SQL counts, respects pending counts and never flushes either', () => {
  const f = fixture(); try {
    assert.equal(f.buy(46).res, 1); const fresh = new Player(f.repo, f.p.row); f.session.player = fresh;
    assert.equal(f.invoke(19026, { activity_id: 5 }).buy_list.find(r => r.shop_id === 46).num, 1);
    fresh.read<any>('welfare').giftBought['46'] = 2; fresh.markDirty('welfare'); const rows = f.db.all('SELECT * FROM role_module ORDER BY module');
    assert.equal(f.invoke(19026, { activity_id: 5 }).buy_list.find(r => r.shop_id === 46).num, 2); assert.equal(fresh.dirtyCount, 1); assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), rows);
  } finally { f.db.close(); }
});
test('snapup activity row uses exactly the native query week and appears only with valid eligible offers', () => {
  const f = fixture(); try {
    const panel = f.invoke(19026, { activity_id: 5 }), list = f.invoke(19002).activity_list.filter(r => r.activity_id === 5);
    assert.equal(list.length, 1); assert.equal(list[0].status, 1); assert.equal(list[0].start_time, panel.start_time); assert.equal(list[0].end_time, panel.end_time);
    assert.equal(f.invoke(19026, { activity_id: 999 }).buy_list.length, 0);
    f.world.deps.config.openTime = 0; assert.deepEqual(f.invoke(19002).activity_list.filter(r => r.activity_id === 5), []); assert.equal(f.invoke(19026, { activity_id: 5 }).buy_list.length, 0);
  } finally { f.db.close(); }
});
for (const field of ['gift_id', 'price']) test(`malformed snapup ${field} cannot emit an invalid native shop or take payment`, () => {
  const f = fixture(); try {
    f.data.record<any>('activity_gift_snap_up_data', '2', 100006)![field] = NaN; const before = f.state();
    assert.deepEqual(f.invoke(19026, { activity_id: 5 }).buy_list, []); assert.equal(f.buy(46).res, 0); assert.deepEqual(f.state(), before);
  } finally { f.db.close(); }
});
