import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WelfareModule } from '../src/game/modules/welfare.ts';
import { RechargeModule } from '../src/game/modules/recharge.ts';
import { getWallet, getRes } from '../src/game/services/wallet.ts';
import { getBag } from '../src/game/services/item.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: 'welfare-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'WelfareProof', lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(repo, row), packets: any[] = [], handlers = new Map<number, any>();
  let now = Date.parse('2026-10-21T23:59:59+08:00') / 1000;
  const world: any = { now: () => now, deps: { ...WORLD_DEPS(data), repo }, log: { info() {}, warn() {}, error() {} } };
  const session: any = { player, world, send(cmd: number, value: any) {
    encodeFrame(cmd, schemas[cmd], value, { fillDefaults: true }); packets.push({ cmd, data: structuredClone(value) });
  } };
  new WelfareModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new RechargeModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  getWallet(player).res[String(RES_ATTR.gold)] = 100000; player.markDirty('wallet'); getBag(player); new WelfareModule().onEnter({cmd: 0, data: {}, session, world} as any); new RechargeModule().onEnter({cmd: 0, data: {}, session, world} as any); call(30101); call(30105); call(12301); player.flush(true);
  const state = (subject = player) => Object.fromEntries(['welfare', 'wallet', 'bag', 'recharge'].map(k => [k, structuredClone(subject.get(k, () => ({})))]));
  return { db, repo, data, player, call, packets, state, enterRecharge: () => new RechargeModule().onEnter({cmd: 0, data: {}, session, world} as any), enter: () => new WelfareModule().onEnter({cmd: 0, data: {}, session, world} as any), reload: () => state(new Player(repo, repo.getRole(player.rid)!)),
    setNow: (date: string) => now = Date.parse(date) / 1000 };
}

for (const [cmd, args] of [[30102, {}], [30103, {}], [30104, {}], [30107, { card_id: 103002 }],
  [30114, { fund_id: 1 }], [30115, {}], [30117, { gift_id: 999986 }], [30119, { gift_id: 999986 }], [12304, { reward_id: 1 }]] as const) {
  test(`welfare ${cmd} commits reward and marker together, discards success packets on failed durable write`, () => {
    const f = fixture(); try {
      f.call(12302, { type: 8, reward_id: 81 }); f.call(12302, { type: 0, reward_id: 51 });
      if (cmd === 30104 || cmd === 30115) f.call(12302, {reward_id: 4});
      const w: any = f.player.get('welfare', () => ({})); w.contDays = 3; w.accDays = 3; w.lastSignDay = '2026-10-21';
      if (cmd === 30102) { w.lastSignDay = '2026-10-20'; w.contDays = 2; }
      f.player.markDirty('welfare'); f.player.flush(true);
      const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
      f.repo.transaction = action => transaction(() => { action(); throw Error('welfare-write-failure'); });
      assert.equal(f.call(cmd, args).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
      assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
      f.repo.transaction = transaction; assert.equal(f.call(cmd, args).res, 1);
      assert.ok(f.packets.some(p => p.cmd === 17021)); assert.deepEqual(f.reload(), f.state());
      const after = f.state(); assert.equal(f.call(cmd, args).res, 0); assert.deepEqual(f.state(), after);
    } finally { f.db.close(); }
  });
}

test('month cards reset at Shanghai midnight without a preceding query; renewal never grants a second reward that day', () => {
  const f = fixture(); try {
    assert.equal(f.call(12302, { type: 8, reward_id: 81 }).res, 1);
    assert.equal(f.call(30107, { card_id: 103002 }).res, 1);
    const gold = getRes(f.player, RES_ATTR.gold);
    assert.equal(f.call(12302, { type: 8, reward_id: 81 }).res, 1);
    assert.equal(f.call(30107, { card_id: 103002 }).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold);
    f.setNow('2026-10-22T00:00:00+08:00'); assert.equal(f.call(30107, { card_id: 103002 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold + 200);
    f.setNow('2026-10-21T23:59:59+08:00'); assert.equal(f.call(30107, { card_id: 103002 }).res, 0);
    f.setNow('2026-10-22T00:00:00+08:00'); assert.equal(f.call(30107, { card_id: 103002 }).res, 0);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('ordinary real payments accumulate both native card thresholds and grant each thirty-day card once', () => {
  const f = fixture(); try {
    for (let i = 0; i < 4; i++) assert.equal(f.call(12302, { reward_id: 1 }).res, 1);
    let cards = f.call(30105).card_list;
    assert.equal(cards.find((c: any) => c.card_id === 103001).charge, 24);
    assert.equal(cards.find((c: any) => c.card_id === 103001).expire, 0);
    assert.equal(f.call(30107, { card_id: 103001 }).res, 0);
    assert.equal(f.call(12302, { reward_id: 1 }).res, 1);
    cards = f.call(30105).card_list; const initial = cards.find((c: any) => c.card_id === 103001);
    assert.equal(initial.buy_times, 1); assert.equal(initial.charge, 30); assert.ok(initial.expire > 0);
    const gold = getRes(f.player, RES_ATTR.gold); assert.equal(f.call(30107, { card_id: 103001 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold + 120);
    for (let i = 0; i < 12; i++) assert.equal(f.call(12302, { reward_id: 1 }).res, 1);
    cards = f.call(30105).card_list;
    assert.equal(cards.find((c: any) => c.card_id === 103001).expire, initial.expire);
    assert.equal(cards.find((c: any) => c.card_id === 103001).buy_times, 1);
    assert.equal(cards.find((c: any) => c.card_id === 103002).buy_times, 1);
    assert.equal(cards.find((c: any) => c.card_id === 103002).charge, 98);
    assert.equal(f.call(30107, { card_id: 103001 }).res, 0);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('expired month cards require fresh progress; querying old lifetime recharge never auto-activates cards', () => {
  const f = fixture(); try {
    const w: any = f.player.get('welfare', () => ({}));
    w.cards = [{ cardId: 103001, expire: Date.parse('2026-10-20T12:00:00+08:00') / 1000, isAward: 1, charge: 30, buyTimes: 1 }];
    f.player.markDirty('welfare');
    assert.equal(f.call(12302, { reward_id: 1 }).res, 1);
    let card = f.call(30105).card_list.find((c: any) => c.card_id === 103001);
    assert.equal(card.charge, 6); assert.equal(card.buy_times, 1);
    assert.equal(f.call(12302, { reward_id: 1 }).res, 1);
    assert.equal(f.call(30105).card_list.find((c: any) => c.card_id === 103001).charge, 12);
    for (let i = 0; i < 3; i++) assert.equal(f.call(12302, { reward_id: 1 }).res, 1);
    card = f.call(30105).card_list.find((c: any) => c.card_id === 103001);
    assert.equal(card.buy_times, 2); assert.equal(card.charge, 30);
    assert.equal(f.call(30107, { card_id: 103001 }).res, 1);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('gold premium product includes its own supreme month without qualifying another card', () => {
  const f = fixture(); try {
    assert.equal(f.call(12302, { reward_id: 81 }).res, 1);
    const now = Date.parse('2026-10-21T23:59:59+08:00') / 1000;
    const cards = f.call(30105).card_list;
    const own = cards.find((c: any) => c.card_id === 103002); assert.equal(own.buy_times, 1); assert.equal(own.expire, now + 30 * 86400);
    assert.equal(cards.find((c: any) => c.card_id === 103001).buy_times, 0);
    assert.equal(f.call(30107, { card_id: 103002 }).res, 1);
    assert.equal(f.call(12302, { reward_id: 81 }).res, 1);
    const renewed = f.call(30105).card_list;
    assert.equal(renewed.find((c: any) => c.card_id === 103002).expire, now + 60 * 86400);
    assert.equal(renewed.find((c: any) => c.card_id === 103001).expire, 0);
    assert.equal(f.call(30107, { card_id: 103002 }).res, 0);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('legacy claimed month card has no invented old date; expiration and unowned cards never grant rewards', () => {
  const f = fixture(); try {
    f.player.set('welfare', { cards: [{ cardId: 103002, expire: Date.parse('2026-10-23T00:00:00+08:00') / 1000, isAward: 1, charge: 98, buyTimes: 1 }] });
    assert.equal(f.call(30105).card_list.find((c: any) => c.card_id === 103002).is_award, 1);
    f.enter(); // Login anchors this undated legacy claim; panel queries remain read-only.
    assert.equal(f.call(30107, { card_id: 103002 }).res, 0);
    f.setNow('2026-10-22T00:00:00+08:00'); assert.equal(f.call(30107, { card_id: 103002 }).res, 1);
    f.setNow('2026-10-23T00:00:01+08:00'); assert.equal(f.call(30107, { card_id: 103002 }).res, 0);
    assert.equal(f.call(30107, { card_id: 103001 }).res, 0);
  } finally { f.db.close(); }
});

test('milestone claimed on day three does not hide the day seven claim, and month rollover cannot be rewound for duplicate signs', () => {
  const f = fixture(); try {
    const w: any = f.player.get('welfare', () => ({}));
    Object.assign(w, { contDays: 3, contAwardGot: [3], lastSignDay: '2026-10-21' }); f.player.markDirty('welfare');
    assert.equal(f.call(30101).is_cont_award, 1);
    Object.assign(w, { contDays: 7 }); f.player.markDirty('welfare');
    assert.equal(f.call(30101).is_cont_award, 0); assert.equal(f.call(30103).res, 1); assert.equal(f.call(30101).is_cont_award, 1);
    f.setNow('2026-11-01T00:00:00+08:00'); assert.equal(f.call(30102).res, 1); assert.equal(f.call(30101).cont_days, 1);
    f.setNow('2026-10-31T23:59:59+08:00'); assert.equal(f.call(30102).res, 0);
    f.setNow('2026-11-01T00:00:00+08:00'); assert.equal(f.call(30102).res, 0);
  } finally { f.db.close(); }
});

test('signing after a missed day gives the highlighted cumulative reward, never the first streak reward', () => {
  const f = fixture(); try {
    const w: any = f.player.get('welfare', () => ({}));
    Object.assign(w, { accDays: 2, contDays: 2, lastSignDay: '2026-10-19' }); f.player.markDirty('welfare');
    const gold = getRes(f.player, RES_ATTR.gold);
    assert.equal(f.call(30102).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), gold + 200);
    const info = f.call(30101); assert.equal(info.acc_days, 3); assert.equal(info.cont_days, 1);
    assert.equal(info.is_cont_award, 1); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('continuous sign rewards use only the current cycle and exact day three or seven', () => {
  const f = fixture(); try {
    let w: any = f.player.get('welfare', () => ({}));
    Object.assign(w, { contDays: 3, lastSignDay: '2026-10-21' }); f.player.markDirty('welfare');
    const coin = getRes(f.player, RES_ATTR.coin);
    assert.equal(f.call(30103).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.coin), coin + 1000000);
    assert.equal(f.call(30103).res, 0);
    w = f.player.read('welfare'); // Rejection rolls the cache back to an independent snapshot.
    Object.assign(w, { contDays: 7, contAwardGot: [] }); f.player.markDirty('welfare');
    const coin7 = getRes(f.player, RES_ATTR.coin);
    assert.equal(f.call(30103).res, 1); assert.deepEqual(w.contAwardGot, [7]);
    assert.equal(getRes(f.player, RES_ATTR.coin), coin7 + 2000000);
    Object.assign(w, { contDays: 8, contAwardGot: [] }); f.player.markDirty('welfare');
    const durable = f.reload();
    assert.equal(f.call(30101).is_cont_award, 1); assert.equal(f.call(30103).res, 0);
    assert.deepEqual(f.reload(), durable); assert.equal(f.player.flush(true), true);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('monthly sign grid resets once at Shanghai month boundary and cannot replay day thirty indefinitely', () => {
  const f = fixture(); try {
    const w: any = f.player.get('welfare', () => ({}));
    Object.assign(w, { accDays: 29, contDays: 2, lastSignDay: '2026-10-20' }); f.player.markDirty('welfare');
    assert.equal(f.call(30102).res, 1); assert.equal(f.call(30101).acc_days, 30);
    f.setNow('2026-10-22T12:00:00+08:00'); const gold = getRes(f.player, RES_ATTR.gold);
    assert.equal(f.call(30102).res, 0); assert.equal(getRes(f.player, RES_ATTR.gold), gold);
    f.setNow('2026-11-01T00:00:00+08:00'); assert.equal(f.call(30101).acc_days, 0);
    assert.equal(f.call(30102).res, 1); assert.equal(f.call(30101).acc_days, 1);
    f.setNow('2026-10-31T23:59:59+08:00'); assert.equal(f.call(30102).res, 0);
    f.setNow('2026-11-01T00:00:00+08:00'); assert.equal(f.call(30102).res, 0);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('paid welfare gifts resolve exact alternate weekly and monthly SKUs rather than the first matching price', () => {
  const f = fixture(); try {
    assert.equal(f.call(12302, { reward_id: 3505 }).res, 1);
    assert.ok(f.packets.some(p => p.cmd === 30109 && p.data.gift_id === 3505));
    assert.equal(f.state().welfare.giftBought['3505'], 1);
    assert.equal(f.state().welfare.giftBought['21'], undefined);
    assert.equal(f.state().bag.items.filter((i: any) => i.base_id === 2000158).reduce((n: number, i: any) => n + i.num, 0), 1);
    assert.equal(f.call(12302, { reward_id: 10003 }).res, 1);
    assert.equal(f.state().welfare.giftBought['10003'], 1);
    assert.equal(f.state().recharge.total_yuan, 0);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('daily gift chooses the actual long-term reward row and rejects duplicate payments before increasing cash totals', () => {
  const f = fixture(); try {
    assert.equal(f.call(12302, { reward_id: 13 }).res, 1);
    assert.equal(f.state().bag.items.filter((i: any) => i.base_id === 1000050).reduce((n: number, i: any) => n + i.num, 0), 300);
    assert.equal(f.state().bag.items.some((i: any) => i.base_id === 13), false);
    const before = f.state(); assert.equal(f.call(12302, { reward_id: 13 }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.packets.some(p => p.cmd === 17021 || p.cmd === 30109), false);
  } finally { f.db.close(); }
});

test('daily all-purchase costs 180 gold and grants all exact SKUs atomically without paid credit', () => {
  const f = fixture(); try {
    const info = f.call(30108); assert.equal(info.day_package_id, 16); assert.equal(info.day_pkg_price, 18); assert.equal(info.day_pkg_old_price, 19);
    assert.ok(info.week_rtime > Date.parse('2026-10-21T23:59:59+08:00') / 1000);
    assert.ok(info.month_rtime > info.week_rtime);
    assert.equal(f.call(12302, { reward_id: 16 }).res, 1);
    assert.deepEqual(f.state().welfare.giftBought, { '11': 1, '12': 1, '13': 1 });
    assert.equal(f.state().recharge.total_yuan, 0); assert.equal(getRes(f.player, RES_ATTR.gold), 100200);
    const before = f.state(); assert.equal(f.call(12302, { reward_id: 16 }).res, 0); assert.deepEqual(f.state(), before);
    f.setNow('2026-10-22T00:00:00+08:00'); assert.equal(f.call(12302, { reward_id: 11 }).res, 1);
    const partial = f.state(); assert.equal(f.call(12302, { reward_id: 16 }).res, 0); assert.deepEqual(f.state(), partial);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('daily weekly and monthly purchase markers reset on their own boundaries without needing a preceding panel query', () => {
  const f = fixture(); try {
    assert.equal(f.call(12302, { reward_id: 12 }).res, 1);
    for (let i = 0; i < 3; i++) assert.equal(f.call(12302, { reward_id: 3505 }).res, 1);
    for (let i = 0; i < 3; i++) assert.equal(f.call(12302, { reward_id: 31 }).res, 1);
    assert.equal(f.call(12302, { reward_id: 3505 }).res, 0); assert.equal(f.call(12302, { reward_id: 31 }).res, 0);
    f.setNow('2026-10-22T00:00:00+08:00');
    assert.equal(f.call(12302, { reward_id: 12 }).res, 1); assert.equal(f.call(12302, { reward_id: 3505 }).res, 1);
    assert.equal(f.call(12302, { reward_id: 31 }).res, 0);
    f.setNow('2026-11-01T00:00:00+08:00'); assert.equal(f.call(12302, { reward_id: 31 }).res, 1);
    const before = f.state(); f.setNow('2026-10-21T12:00:00+08:00');
    for (const id of [12, 3505, 31]) assert.equal(f.call(12302, { reward_id: id }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('gift level gates missing exact products and permanent purchase caps cannot manufacture recharge credit', () => {
  const f = fixture(); try {
    assert.equal(f.call(12302, { reward_id: 91 }).res, 1);
    for (const id of [91, 27, 3212]) { const before = f.state(); assert.equal(f.call(12302, { reward_id: id }).res, 0); assert.deepEqual(f.state(), before); }
    f.player.updateRole({ lev: 109 }); const before = f.state();
    assert.equal(f.call(12302, { reward_id: 3505 }).res, 0); assert.deepEqual(f.state(), before);
    assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('gift cash VIP wallet contents and period counts roll back after a durable write failure then retry once', () => {
  const f = fixture(); try {
    const before = f.state(), row = { ...f.repo.getRole(f.player.rid) }, transaction = f.repo.transaction.bind(f.repo);
    f.repo.transaction = action => transaction(() => { action(); throw Error('gift-write-failure'); });
    assert.equal(f.call(12302, { reward_id: 16 }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    assert.deepEqual({ ...f.repo.getRole(f.player.rid) }, row); assert.deepEqual(f.packets.map(p => p.cmd), [12302]);
    f.repo.transaction = transaction; assert.equal(f.call(12302, { reward_id: 16 }).res, 1);
    assert.equal(f.state().recharge.total_yuan, 0); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('sign recharge bonus repeats the exact current signed cell once for any amount that day, independent of cumulative charge activity', () => {
  const f = fixture(); try {
    assert.equal(f.call(30104).res, 0);
    const w: any = f.player.get('welfare', () => ({}));
    Object.assign(w, { accDays: 2, contDays: 0, lastSignDay: '2026-10-19' }); f.player.markDirty('welfare');
    assert.equal(f.call(30102).res, 1); assert.equal(f.call(30101).is_crg_award, 0);
    assert.equal(f.call(30104).res, 0);
    assert.equal(f.call(12302, { reward_id: 11 }).res, 1);
    assert.equal(f.call(30104).res, 0); assert.equal(f.call(12302, {reward_id: 1}).res, 1);
    const gold = getRes(f.player, RES_ATTR.gold), activity = structuredClone(f.player.get('activity', () => ({})));
    assert.equal(f.call(30104).res, 1); assert.equal(getRes(f.player, RES_ATTR.gold), gold + 200);
    assert.equal(f.call(30101).is_crg_award, 1); assert.equal(f.call(30104).res, 0);
    assert.deepEqual(f.player.get('activity', () => ({})), activity);
    f.setNow('2026-10-22T00:00:00+08:00'); assert.equal(f.call(30104).res, 0);
    assert.equal(f.call(30102).res, 1); assert.equal(f.call(30104).res, 0);
    assert.equal(f.call(12302, { reward_id: 11 }).res, 1); assert.equal(f.call(30104).res, 0);
    assert.equal(f.call(12302, {reward_id: 1}).res, 1); assert.equal(f.call(30104).res, 1);
    f.setNow('2026-10-21T23:59:59+08:00'); assert.equal(f.call(30104).res, 0);
    f.setNow('2026-10-22T12:00:00+08:00'); assert.equal(f.call(30104).res, 0);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('premium fund sends real activation fields and day one; later rewards need Shanghai dates and preceding claims', () => {
  const f = fixture(); try {
    let info = f.call(12303); assert.ok(info.fund_list.every((r: any) => r.fund_status === 0 && r.day === 0));
    assert.equal(f.call(12304, { reward_id: 1 }).res, 0); f.call(12302, { reward_id: 81 });
    info = f.call(12303); const fund = info.fund_list.find((r: any) => r.id === 81);
    assert.equal(fund.fund_status, 1); assert.equal(fund.day, 1); assert.ok(fund.active_time > 0); assert.ok(fund.expire_time > fund.active_time);
    assert.deepEqual(info.card_list.map((c: any) => c.id).sort(), [103002]); assert.equal(f.call(12304, { reward_id: 1 }).res, 1);
    assert.equal(f.call(12304, { reward_id: 2 }).res, 0);
    f.setNow('2026-10-23T00:00:00+08:00'); assert.equal(f.call(12303).fund_list.find((r: any) => r.id === 81).day, 3);
    assert.equal(f.call(12304, { reward_id: 3 }).res, 0); assert.equal(f.call(12304, { reward_id: 2 }).res, 1);
    assert.equal(f.call(12304, { reward_id: 3 }).res, 1); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('growth fund requires its exact purchased stage, sends grade as a stage and advances after the six configured rows', () => {
  const f = fixture(); try {
    assert.deepEqual(f.call(30112), { grade: 1, fund_list: [] });
    assert.equal(f.call(30114, { fund_id: 1 }).res, 0); assert.equal(f.call(30115).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.gold), 100000);
    assert.equal(f.call(12302, { reward_id: 52 }).res, 0); assert.equal(f.call(12302, { reward_id: 51 }).res, 1);
    assert.equal(f.call(30112).fund_list.length, 6); const before = f.state();
    assert.equal(f.call(12302, { reward_id: 51 }).res, 0); assert.deepEqual(f.state(), before);
    assert.equal(f.call(30114, { fund_id: 7 }).res, 0);
    for (let id = 1; id <= 6; id++) assert.equal(f.call(30114, { fund_id: id }).res, 1);
    assert.deepEqual(f.call(30112), { grade: 2, fund_list: [] });
    assert.equal(f.call(12302, { reward_id: 52 }).res, 1);
    assert.deepEqual(f.call(30112).fund_list.map((r: any) => r.fund_id), [7, 8, 9, 10, 11, 12]);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('30115 native daily gift button claims the eighteen-yuan reward once and never takes growth fund rows', () => {
  const f = fixture(); try {
    assert.equal(f.call(30115).res, 0); f.call(12302, { reward_id: 2 });
    assert.equal(f.call(30108).is_reward, 0); assert.equal(f.call(30115).res, 1);
    assert.equal(f.call(30108).is_reward, 1); assert.equal(f.call(12302, { type: 3, reward_id: 7 }).res, 0);
    assert.deepEqual(f.state().welfare.funds, {}); assert.equal(f.call(30115).res, 0);
    f.setNow('2026-10-22T00:00:00+08:00'); const before = f.state(); assert.equal(f.call(30115).res, 0);
    assert.deepEqual(f.state(), before); // Refusal cannot commit the new-day repair.
    f.enterRecharge(); // Login still persists the daily rollover; queries only project it.
    assert.equal(getRes(f.player, RES_ATTR.every_day_charge), 0); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('12310/12311 double-charge claim cannot spend gold or manufacture cash recharge from cultivation product prices', () => {
  const f = fixture(); try {
    f.call(12302, { reward_id: 2 }); const before = f.state(), role = structuredClone(f.player.row);
    assert.deepEqual(f.call(12310), { is_show: 0, status: 0, record_id: 0, list: [], is_alert: 0, end_time: 0 });
    assert.equal(f.call(12311).res, 0); assert.deepEqual(f.packets.map(p => p.cmd), [12311]);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before); assert.deepEqual({ ...f.player.row }, role);
  } finally { f.db.close(); }
});
