import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { ShopModule, getShopSave } from '../src/game/modules/shop.ts';
import { getRes, getWallet, addRes } from '../src/game/services/wallet.ts';
import { getBag, countItem } from '../src/game/services/item.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { grantByDesc, checkConds } from '../src/game/services/rewards.ts';
import { pushRoleData } from '../src/game/modules/role.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { weekStartOf } from '../src/game/services/mingzhaoRules.ts';

const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: 'shop-economy-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'ShopProof', lev: 160, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(repo, row), packets: any[] = [], handlers = new Map<number, any>();
  let now = 1792500000;
  const deps: any = { ...WORLD_DEPS(data), repo };
  deps.config.marketPool = Object.fromEntries([1, 2, 3, 4, 5, 6].map(type => [type, [{ base_id: 105010, num: 50, price: 100, label: 'gold' }]]));
  const world: any = { deps, now: () => now, log: { info() {}, warn() {}, error() {} }, getOnline: () => session };
  const session: any = { player, world, send(cmd: number, value: any) {
    if ([12100, 12101, 12110, 12111, 12112, 12199, 17021].includes(cmd)) encodeFrame(cmd, schemas[cmd], value); packets.push({ cmd, data: structuredClone(value) });
  } };
  new ShopModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: any) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  call(12100, { type: 601 });
  for (let type = 1; type <= 6; type++) call(12110, { type });
  const state = (subject = player) => structuredClone({ wallet: getWallet(subject), bag: getBag(subject), shop: getShopSave(subject) });
  const reload = () => state(new Player(repo, repo.getRole(player.rid)!));
  state(); player.flush(true); packets.length = 0;
  return { db, repo, data, player, packets, call, state, reload, setNow: (value: number) => { now = value; } };
}

test('actual summon-shop jade reward purchases configured hero fragments and persists exact counts', () => {
  const f = fixture(); try {
    grantByDesc(f.player, { type: 'gain', label: 'item', base_id: 18, num: 90 });
    assert.equal(getRes(f.player, RES_ATTR.jade), 90); assert.equal(countItem(f.player, 18), 0);
    const result = f.call(12101, { type: 601, id: 601001, num: 2, use_type: 0 });
    assert.equal(result.today_buy_count, 2); assert.equal(result.total_buy_count, 2); assert.equal(result.week_buy_count, 2);
    assert.equal(getRes(f.player, RES_ATTR.jade), 0); assert.equal(countItem(f.player, 105010), 100); assert.deepEqual(f.reload(), f.state());
    assert.ok(f.packets.some(packet => packet.cmd === 17021 && packet.data.list.some(item => item.base_id === 105010 && item.num === 100)));
    const before = f.state(); f.call(12101, { type: 601, id: 601001, num: 1 });
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before); assert.equal(f.packets.some(p => p.cmd === 17021), false);
  } finally { f.db.close(); }
});

test('shop rejects invalid batch parameters and limits without payment or reward', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.gold, 10000); f.player.flush(true); const before = f.state();
    for (const num of [0, -1, 1.5, 32768, NaN]) {
      f.call(12101, { type: 101, id: 101001, num }); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.packets.some(p => p.cmd === 17021), false);
    }
    f.call(12101, { type: 101, id: 101001, num: 6 }); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    f.call(12101, { type: 101, id: 601001, num: 1 }); assert.deepEqual(f.state(), before);
    const result = f.call(12101, { type: 101, id: 101001, num: 5 });
    assert.equal(result.today_buy_count, 5); assert.equal(getRes(f.player, RES_ATTR.gold), 9930); assert.equal(countItem(f.player, 1000110), 5);
  } finally { f.db.close(); }
});

test('shop commits currency, inventory and all claim counters together after storage failure', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.jade, 90); f.player.flush(true); const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
    f.repo.transaction = action => transaction(() => { action(); throw Error('shop-write-failure'); });
    const failed = f.call(12101, { type: 601, id: 601001, num: 2 }); assert.equal(failed.today_buy_count, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.packets.some(p => [17021, 17000, 17001].includes(p.cmd)), false);
    f.repo.transaction = transaction; const result = f.call(12101, { type: 601, id: 601001, num: 2 });
    assert.equal(result.today_buy_count, 2); assert.equal(getRes(f.player, RES_ATTR.jade), 0); assert.equal(countItem(f.player, 105010), 100);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('shop conditions fail closed for unavailable rank and enforce current Shanghai Mingzhao score', () => {
  const f = fixture(); try {
    const rank = f.call(12100, { type: 1001 });
    assert.equal(rank.goods.find((g: any) => g.id === 1001001).check_cond, 1);
    assert.equal(rank.goods.find((g: any) => g.id === 1001014).check_cond, 0);
    addRes(f.player, RES_ATTR.honour, 50000); f.player.flush(true);
    const rankBefore = f.state();
    assert.equal(f.call(12101, { type: 1001, id: 1001014, num: 1 }).today_buy_count, 0);
    assert.deepEqual(f.state(), rankBefore);

    const rune = f.call(12100, { type: 1701 });
    assert.equal(rune.goods.find((g: any) => g.id === 1701001).check_cond, 1);
    assert.equal(rune.goods.find((g: any) => g.id === 1701009).check_cond, 0);
    assert.equal(rune.goods.find((g: any) => g.id === 1701015).check_cond, 0);
    addRes(f.player, RES_ATTR.nether_fruit, 1500); f.player.flush(true);
    const scoreBefore = f.state();
    assert.equal(f.call(12101, { type: 1701, id: 1701009, num: 1 }).today_buy_count, 0);
    assert.deepEqual(f.state(), scoreBefore);

    f.player.set('mingzhao', { weekStart: weekStartOf(1792500000), score: 30000 });
    f.player.flush(true);
    assert.equal(f.call(12100, { type: 1701 }).goods.find((g: any) => g.id === 1701009).check_cond, 1);
    assert.equal(f.call(12101, { type: 1701, id: 1701009, num: 1 }).today_buy_count, 1);
    assert.equal(getRes(f.player, RES_ATTR.nether_fruit), 0);

    f.player.set('mingzhao', { weekStart: weekStartOf(1792500000) - 7 * 86400, score: 50000 });
    f.player.flush(true);
    assert.equal(f.call(12100, { type: 1701 }).goods.find((g: any) => g.id === 1701015).check_cond, 0);
  } finally { f.db.close(); }
});

test('shop refuses malformed durable state instead of trusting a healthy warm cache', () => {
  const f = fixture(); try {
    const before = f.state();
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.player.rid, 'shop');
    assert.throws(() => f.call(12100, { type: 601 }), /商城存档异常|持久存档无法读取/);
    assert.deepEqual(f.repo.loadModule(f.player.rid, 'shop', null), null);
    assert.deepEqual(f.player.peek('shop'), before.shop);
  } finally { f.db.close(); }
});

test('shop rejects impossible durable weekly keys before rollover can normalize them', () => {
  const f = fixture(); try {
    const warm = structuredClone(f.player.peek('shop'));
    const saved = structuredClone(f.repo.loadModule<any>(f.player.rid, 'shop', null));
    saved.week = '2026-W99';
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify(saved), f.player.rid, 'shop');
    assert.throws(() => f.call(12100, { type: 601 }), /商城存档异常/);
    assert.deepEqual(f.player.peek('shop'), warm);
  } finally { f.db.close(); }
});

test('shop rejects stale pending counters and preserves durable purchase history', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.jade, 90); assert.equal(f.call(12101, { type: 601, id: 601001, num: 2 }).today_buy_count, 2);
    const durable = structuredClone(f.repo.loadModule<any>(f.player.rid, 'shop', null));
    const stale = structuredClone(durable); stale.buy['601001'].today = 0; stale.buy['601001'].total = 0; stale.buy['601001'].week = 0;
    f.player.set('shop', stale); const before = f.repo.loadModule<any>(f.player.rid, 'shop', null);
    assert.throws(() => f.call(12100, { type: 601 }), /商城存档异常/);
    assert.deepEqual(f.repo.loadModule<any>(f.player.rid, 'shop', null), before);
    assert.throws(() => f.repo.saveModule(f.player.rid, 'shop', stale), /商城存档异常/);
  } finally { f.db.close(); }
});

test('unknown shop condition cannot be bypassed through purchase even when legacy callers stay permissive', () => {
  const f = fixture(); try {
    const row = f.data.record<any>('shop_data', '1', 601001)!;
    row.conds = { '0': { type: 'cond', label: 'future_cross_server_ticket', target_value: '1' } };
    addRes(f.player, RES_ATTR.jade, 90); f.player.flush(true);
    assert.equal(f.call(12100, { type: 601 }).goods.find((g: any) => g.id === 601001).check_cond, 0);
    const before = f.state();
    assert.equal(f.call(12101, { type: 601, id: 601001, num: 1 }).today_buy_count, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

for (const [name, conds] of Object.entries({
  text: 'invalid', scalar: 1, boolean: false, junk: { junk: true },
  mixed: [{ type: 'cond', label: 'lev', target_value: '1' }, { nonsense: true }],
  wrongType: { type: 'gain', label: 'gold', num: 1 },
  missingLabel: { type: 'cond', target_value: '1' },
  nanLevel: { type: 'cond', label: 'lev', target_value: 'NaN' },
  emptyVip: { type: 'cond', label: 'vip_lev', target_value: '' },
  fractionalRank: { type: 'cond', label: 'kfdan_level', target_value: '0.5' },
  negativeScore: { type: 'cond', label: 'dungeon_rune_week_score', target_value: '-1' },
  missingScore: { type: 'cond', label: 'dungeon_rune_week_score' },
  booleanScore: { type: 'cond', label: 'dungeon_rune_week_score', target_value: false },
  malformedDays: { type: 'cond', label: 'week_day', target_value: '[1,bad]' },
  emptyDays: { type: 'cond', label: 'week_day', target_value: '[]' },
  invalidDay: { type: 'cond', label: 'week_day', target_value: '[1,8]' },
  stringDay: { type: 'cond', label: 'week_day', target_value: '["1"]' },
  capacity: { type: 'cond', label: 'fight_capacity', target_value: '1' },
  realm: { type: 'cond', label: 'realm', target_value: '[{2,1}]' },
  realmEqual: { type: 'cond', label: 'realm_equal', target_value: '1' },
})) test(`shop rejects unproven condition ${name} without economic changes`, () => {
  const f = fixture(); try {
    f.data.record<any>('shop_data', '1', 601001)!.conds = conds;
    addRes(f.player, RES_ATTR.jade, 90); f.player.flush(true);
    const before = f.state();
    assert.equal(f.call(12100, { type: 601 }).goods.find((g: any) => g.id === 601001).check_cond, 0);
    assert.equal(f.call(12101, { type: 601, id: 601001, num: 1 }).today_buy_count, 0);
    assert.equal(f.packets.some(p => p.cmd === 17021), false);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('Mingzhao shop score is read-only, rejects malformed saves and expires at Shanghai Monday', () => {
  const f = fixture(); try {
    const monday = Date.parse('2026-11-02T00:00:00+08:00') / 1000;
    f.setNow(monday + 7 * 86400 - 1);
    const visible = () => f.call(12100, { type: 1701 }).goods.find((g: any) => g.id === 1701009).check_cond;
    assert.equal(f.repo.listModules(f.player.rid).includes('mingzhao'), false);
    assert.equal(visible(), 0); f.player.saveAll();
    assert.equal(f.repo.listModules(f.player.rid).includes('mingzhao'), false);
    for (const score of ['30000', -1, 30000.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      f.player.set('mingzhao', { weekStart: monday, score });
      assert.equal(visible(), 0);
    }
    f.player.set('mingzhao', { weekStart: monday, score: 30000 }); f.player.flush(true);
    const before = f.repo.loadModule(f.player.rid, 'mingzhao', null);
    assert.equal(visible(), 1);
    f.setNow(monday + 7 * 86400); assert.equal(visible(), 0);
    f.player.saveAll(); assert.deepEqual(f.repo.loadModule(f.player.rid, 'mingzhao', null), before);
  } finally { f.db.close(); }
});

test('condition strictness is opt-in and valid ISO weekday arrays retain their meaning', () => {
  const f = fixture(); try {
    const ctx: any = { world: { now: () => Date.parse('2026-11-02T00:00:00+08:00') / 1000 } };
    for (const label of ['fight_capacity', 'realm', 'realm_equal', 'future_cross_server_ticket', 'kfdan_level']) {
      const cond = { type: 'cond', label, target_value: '1' };
      assert.equal(checkConds(ctx, f.player, cond).ok, true);
      assert.equal(checkConds(ctx, f.player, cond, { strict: true }).ok, false);
    }
    for (const target_value of ['1', '[1,6,7]'])
      assert.equal(checkConds(ctx, f.player, { type: 'cond', label: 'week_day', target_value }, { strict: true }).ok, true);
    assert.equal(checkConds(ctx, f.player, { type: 'cond', label: 'week_day', target_value: '[6,7]' }, { strict: true }).ok, false);
  } finally { f.db.close(); }
});

test('shop batch prices sum individual tiers and resource goods land in the native wallet', () => {
  const f = fixture(); try {
    const row = f.data.record<any>('shop_data', '1', 601001)!;
    row.base_id = 18; row.num = 1; row.today_buy_loss = {
      first: { min_count: 0, max_count: 0, loss: { '0': { type: 'loss', label: 'gold', num: 10 } } },
      later: { min_count: 1, max_count: 999, loss: { '0': { type: 'loss', label: 'gold', num: 20 } } } };
    addRes(f.player, RES_ATTR.gold, 50);
    assert.equal(f.call(12101, { type: 601, id: 601001, num: 3 }).today_buy_count, 3);
    assert.equal(getRes(f.player, RES_ATTR.gold), 0); assert.equal(getRes(f.player, RES_ATTR.jade), 3); assert.equal(countItem(f.player, 18), 0);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('malformed raw prices cannot turn into free purchases after descriptor parsing', () => {
  const f = fixture(); try {
    const row = f.data.record<any>('shop_data', '1', 601001)!;
    for (const loss of ['invalid', { junk: true }, { '0': { type: 'gain', label: 'gold', num: 10 } },
      { '0': { type: 'loss', label: 'gold', num: 10 }, '1': { nonsense: true } }]) {
      row.today_buy_loss = { first: { min_count: 0, max_count: 999, loss } };
      const before = f.state(); f.call(12101, { type: 601, id: 601001, num: 1 });
      assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.packets.some(p => p.cmd === 17021), false);
    }
  } finally { f.db.close(); }
});

test('market purchases commit payment, exact goods and sold flag together with duplicate protection', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.gold, 200); f.player.flush(true);
    assert.equal(f.call(12111, { type: 1, pos: 0 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), 100); assert.equal(countItem(f.player, 105010), 50);
    assert.equal(getShopSave(f.player).market['1'].list[0].is_buy, 1); assert.deepEqual(f.reload(), f.state());
    const before = f.state(); assert.equal(f.call(12111, { type: 1, pos: 0 }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.packets.some(p => p.cmd === 17021), false);
  } finally { f.db.close(); }
});

test('market buy failure after all writes rolls back currency, inventory and sold marker and supports retry', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.gold, 100); f.player.flush(true);
    const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
    f.repo.transaction = action => transaction(() => { action(); throw Error('market-buy-write'); });
    assert.equal(f.call(12111, { type: 1, pos: 0 }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.packets.some(p => [17021, 17000, 17001].includes(p.cmd)), false);
    f.repo.transaction = transaction; assert.equal(f.call(12111, { type: 1, pos: 0 }).res, 1);
    assert.equal(countItem(f.player, 105010), 50); assert.equal(getRes(f.player, RES_ATTR.gold), 0);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('free and paid market refresh failures preserve the entire shelf, balance and counters', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.hero_soul, 10000); f.player.flush(true);
    const transaction = f.repo.transaction.bind(f.repo);
    for (const free of [true, false]) {
      const before = f.state();
      f.repo.transaction = action => transaction(() => { action(); throw Error('market-refresh-write'); });
      assert.equal(f.call(12112, { type: 1 }).res, 0);
      assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.packets.some(p => p.cmd === 12110), false);
      f.repo.transaction = transaction; assert.equal(f.call(12112, { type: 1 }).res, 1);
      const market = getShopSave(f.player).market['1']; assert.equal(market.free_used, 1);
      assert.equal(market.refresh_used, free ? 0 : 1);
      assert.equal(getRes(f.player, RES_ATTR.hero_soul), free ? 10000 : 5000);
      assert.deepEqual(f.reload(), f.state());
    }
  } finally { f.db.close(); }
});

test('market rejects unknown types and positions before creating shelf or charging currency', () => {
  const f = fixture(); try {
    const before = f.state();
    for (const type of [0, -1, 7, 1.5, NaN]) {
      f.call(12110, { type });
      // NaN cannot occur on wire; do not serialize it in the error echo.
      if (!Number.isFinite(type)) continue;
      assert.equal(f.call(12111, { type, pos: 0 }).res, 0); assert.equal(f.call(12112, { type }).res, 0);
    }
    for (const pos of [-1, 6, 0.5]) assert.equal(f.call(12111, { type: 1, pos }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('Shanghai midnight resets paid and free refresh counts and shop daily limits without resetting lifetime counts', () => {
  const f = fixture(); try {
    f.setNow(Date.parse('2026-10-20T23:59:59+08:00') / 1000); f.call(12110, { type: 1 });
    const save = getShopSave(f.player); save.market['1'].refresh_used = 5; save.market['1'].free_used = 1;
    save.buy['601001'] = { today: 2, total: 9, week: 4 }; f.player.markDirty('shop'); f.player.flush(true);
    assert.equal(f.call(12112, { type: 1 }).res, 0);
    f.setNow(Date.parse('2026-10-21T00:00:00+08:00') / 1000);
    assert.equal(f.call(12112, { type: 1 }).res, 1);
    assert.equal(save.market['1'].refresh_used, 0); assert.equal(save.market['1'].free_used, 1);
    assert.deepEqual(save.buy['601001'], { today: 0, total: 9, week: 4 }); assert.deepEqual(f.reload(), f.state());
    f.setNow(Date.parse('2026-10-21T08:00:00+08:00') / 1000); f.call(12110, { type: 1 });
    assert.equal(save.market['1'].free_used, 1);
  } finally { f.db.close(); }
});

test('all six markets charge only their configured refresh currency and reject beyond daily paid allowance', () => {
  const f = fixture(); try {
    const costs: [number, number, number][] = [[1, RES_ATTR.hero_soul, 5000], [2, RES_ATTR.explore, 50],
      [3, RES_ATTR.gold, 20], [4, RES_ATTR.artifact_soul, 100], [5, RES_ATTR.strategy, 100], [6, RES_ATTR.crushed_stone, 10]];
    for (const [, attr] of costs) addRes(f.player, attr, 100000);
    f.player.flush(true);
    for (const [type, attr, price] of costs) {
      const before = structuredClone(getWallet(f.player).res);
      assert.equal(f.call(12112, { type }).res, 1); assert.deepEqual(getWallet(f.player).res, before);
      for (let i = 1; i <= 5; i++) {
        assert.equal(f.call(12112, { type }).res, 1);
        assert.deepEqual(getWallet(f.player).res, { ...before, [attr]: before[attr] - i * price });
      }
      const final = f.state(); assert.equal(f.call(12112, { type }).res, 0);
      assert.deepEqual(f.state(), final); assert.deepEqual(f.reload(), final);
    }
  } finally { f.db.close(); }
});

test('missing market refresh config never falls back to another markets currency', () => {
  const f = fixture(); try {
    assert.equal(f.call(12112, { type: 3 }).res, 1);
    delete f.data.sheet('shop_data', 'refresh_shop')['3'];
    const before = f.state(); assert.equal(f.call(12112, { type: 3 }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('free market credits recover at the exact hour without charging or resetting the paid-refresh counter', () => {
  const f = fixture(); try {
    const start = Date.parse('2026-10-20T10:00:00+08:00') / 1000; f.setNow(start);
    addRes(f.player, RES_ATTR.artifact_soul, 1000); f.player.flush(true);
    assert.equal(f.call(12110, { type: 4 }).free_refresh_time, 0);
    assert.equal(f.call(12112, { type: 4 }).res, 1);
    const originalShelf = structuredClone(getShopSave(f.player).market['4'].list);
    let view = f.call(12110, { type: 4 }); assert.equal(view.free__count_left, 0); assert.equal(view.free_refresh_time, 3600);
    f.setNow(start + 1800); assert.equal(f.call(12112, { type: 4 }).res, 1);
    view = f.call(12110, { type: 4 }); assert.equal(view.free_refresh_time, 1800); assert.equal(view.refresh_count_left, 4);
    assert.equal(getRes(f.player, RES_ATTR.artifact_soul), 900);
    f.setNow(start + 3599); view = f.call(12110, { type: 4 });
    assert.equal(view.free__count_left, 0); assert.equal(view.free_refresh_time, 1);
    f.setNow(start + 3600); view = f.call(12110, { type: 4 });
    assert.equal(view.free__count_left, 1); assert.equal(view.free_refresh_time, 0); assert.equal(view.refresh_count_left, 4);
    assert.equal(getRes(f.player, RES_ATTR.artifact_soul), 900);
    const before = f.state(); f.call(12110, { type: 4 }); assert.deepEqual(f.state(), before);
    assert.equal(f.call(12112, { type: 4 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.artifact_soul), 900);
    view = f.call(12110, { type: 4 }); assert.equal(view.free__count_left, 0); assert.equal(view.free_refresh_time, 3600);
    assert.equal(view.refresh_count_left, 4); assert.deepEqual(f.reload(), f.state()); assert.equal(originalShelf.length, view.list.length);
    f.setNow(start + 20000); assert.equal(f.call(12110, { type: 4 }).free__count_left, 1);
    assert.equal(f.call(12112, { type: 4 }).res, 1);
    assert.equal(f.call(12110, { type: 4 }).free__count_left, 0);
  } finally { f.db.close(); }
});

test('recovered free refresh remains available after failed persistence and cannot consume or reset the timer twice', () => {
  const f = fixture(); try {
    const start = Date.parse('2026-10-20T10:00:00+08:00') / 1000; f.setNow(start);
    f.call(12112, { type: 3 }); f.setNow(start + 3600);
    const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
    f.repo.transaction = action => transaction(() => { action(); throw Error('recovered-refresh-write'); });
    assert.equal(f.call(12112, { type: 3 }).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.call(12110, { type: 3 }).free__count_left, 1);
    f.repo.transaction = transaction; assert.equal(f.call(12112, { type: 3 }).res, 1);
    assert.equal(f.call(12110, { type: 3 }).free__count_left, 0);
    const after = f.state(); assert.equal(f.call(12112, { type: 3 }).res, 0);
    assert.deepEqual(f.state(), after); assert.deepEqual(f.reload(), after);
  } finally { f.db.close(); }
});

test('legacy exhausted market receives one durable recovery anchor and repeated queries or paid refreshes never postpone it', () => {
  const f = fixture(); try {
    const start = Date.parse('2026-10-20T10:00:00+08:00') / 1000; f.setNow(start); f.call(12110, { type: 5 });
    const st = getShopSave(f.player).market['5']; st.free_used = 1; delete st.next_free_refresh_ts;
    st.last_refresh_ts = start - 99999; f.player.markDirty('shop'); f.player.flush(true);
    assert.equal(f.call(12110, { type: 5 }).free_refresh_time, 3600); f.player.flush(true);
    f.setNow(start + 60); assert.equal(f.call(12110, { type: 5 }).free_refresh_time, 3540);
    assert.equal(getShopSave(new Player(f.repo, f.repo.getRole(f.player.rid)!)).market['5'].next_free_refresh_ts, start + 3600);
    f.setNow(start + 3600); assert.equal(f.call(12110, { type: 5 }).free__count_left, 1);
  } finally { f.db.close(); }
});

test('market refresh after a purchase replaces the sold shelf without tripping the monotonic guard', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.gold, 200); addRes(f.player, RES_ATTR.hero_soul, 100000); f.player.flush(true);
    assert.equal(f.call(12111, { type: 1, pos: 0 }).res, 1);
    const before = structuredClone(getShopSave(f.player).market['1'].list);
    const market = getShopSave(f.player).market['1'];
    market.free_used = 1; market.next_free_refresh_ts = 1792503600; f.player.markDirty('shop'); f.player.flush(true);
    assert.equal(f.call(12112, { type: 1 }).res, 1);
    const after = getShopSave(f.player).market['1'];
    assert.equal(after.refresh_used, 1); assert.notDeepEqual(after.list, before);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('market pool version migration may reroll a legacy shelf while stale lower versions remain rejected', () => {
  const f = fixture(); try {
    f.call(12110, { type: 1 });
    const save = structuredClone(getShopSave(f.player));
    save.market['1'].poolVersion = 7; save.poolVersion = 7; save.market['1'].refresh_used = 5; save.market['1'].free_used = 1;
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify(save), f.player.rid, 'shop');
    f.player.set('shop', save);
    assert.equal(f.call(12110, { type: 1 }).type, 1);
    assert.equal(getShopSave(f.player).market['1'].poolVersion, 8);
    f.player.flush(true);
    assert.deepEqual(f.reload(), f.state());
    const current = structuredClone(f.repo.loadModule<any>(f.player.rid, 'shop', null));
    current.poolVersion = 7; f.player.set('shop', current);
    assert.throws(() => f.call(12110, { type: 1 }), /商城存档异常/);
  } finally { f.db.close(); }
});

test('native VIP descriptions add the tier total only to weapon and kit paid-refresh allowance', () => {
  const f = fixture(); try {
    for (const [vip, bonus] of [[0, 0], [1, 2], [3, 6], [13, 26]]) {
      f.player.row.vip_lev = vip;
      for (let type = 1; type <= 6; type++) {
        const view = f.call(12110, { type }); assert.equal(view.total_refresh, 5 + ([4, 5].includes(type) ? bonus : 0));
      }
    }
    f.player.row.vip_lev = 1; addRes(f.player, RES_ATTR.artifact_soul, 1000); f.player.flush(true);
    f.call(12112, { type: 4 });
    for (let i = 0; i < 7; i++) assert.equal(f.call(12112, { type: 4 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.artifact_soul), 300);
    const before = f.state(); assert.equal(f.call(12112, { type: 4 }).res, 0); assert.deepEqual(f.state(), before);
  } finally { f.db.close(); }
});

test('resource increments reach native attribute-only panels before the full role snapshot overwrites their old value', () => {
  const f = fixture(); try {
    const packets: any[] = [], session: any = { player: f.player, world: { deps: WORLD_DEPS(f.data) },
      send(cmd: number, data: any) { if ([12001, 12011].includes(cmd)) encodeFrame(cmd, schemas[cmd], data, { fillDefaults: true });
        packets.push({ cmd, data: structuredClone(data) }); } };
    pushRoleData(session); assert.equal(packets[0].cmd, 12011);
    addRes(f.player, RES_ATTR.gold, 300); addRes(f.player, RES_ATTR.artifact_soul, 900);
    packets.length = 0; pushRoleData(session);
    assert.equal(packets[0].cmd, 12001); assert.equal(packets[1].cmd, 12011);
    assert.deepEqual(packets[0].data.attrs, [{ key: RES_ATTR.gold, val: 300 }, { key: RES_ATTR.artifact_soul, val: 900 }]);
    packets.length = 0; pushRoleData(session); assert.equal(packets[0].cmd, 12011);
    f.player.commitMutation(() => addRes(f.player, RES_ATTR.gold, -50));
    packets.length = 0; pushRoleData(session); assert.deepEqual(packets[0].data.attrs, [{ key: RES_ATTR.gold, val: 250 }]);
  } finally { f.db.close(); }
});
