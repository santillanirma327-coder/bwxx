import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { ActivityCommonModule, getActivitySave } from '../src/game/modules/activity/common.ts';
import { RechargeModule } from '../src/game/modules/recharge.ts';
import { GmModule } from '../src/game/modules/gm.ts';
import { BagModule } from '../src/game/modules/bag.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { getBag, countItem, addItem } from '../src/game/services/item.ts';
import { getWallet, getRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
const seconds = (date: string) => Date.parse(date) / 1000;
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: 'common-activity-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'CommonProof', lev: 200, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(repo, row), packets: any[] = [], handlers = new Map<number, any>();
  player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '6': 1 } });
  let now = seconds('2026-10-24T10:00:00+08:00');
  const world: any = { now: () => now, deps: { ...WORLD_DEPS(data), repo }, log: { info() {}, warn() {}, error() {} } };
  const session: any = { player, world, remote: '127.0.0.1:1', send(cmd: number, value: any) {
    encodeFrame(cmd, schemas[cmd], value, { fillDefaults: true }); packets.push({ cmd, data: structuredClone(value) });
  } };
  new ActivityCommonModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new RechargeModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new GmModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new BagModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  getActivitySave(player); getBag(player); getWallet(player); player.flush(true);
  const state = (subject = player) => structuredClone({ activity: getActivitySave(subject), wallet: getWallet(subject), bag: getBag(subject) });
  return { db, repo, data, player, world, call, packets, state, enterRecharge: () => new RechargeModule().onEnter({cmd:0,data:{},world,session} as any), reload: () => state(new Player(repo, repo.getRole(player.rid)!)), setNow: (date: string) => now = seconds(date) };
}

for (const [cmd, args] of [[19012, { lev: 15 }], [19103, { id: 100001 }], [31502, { id: 1 }], [19331, { task_id: 1 }]] as const) {
  test(`common claim ${cmd} rolls back durable writes and notifications, then retries once and survives re-login`, () => {
    const f = fixture(); try {
      getActivitySave(f.player).consume!.total = 100;
      f.player.set('activity', { ...getActivitySave(f.player), charge: { cycle: 1, days: 1, last: '2026-10-24', his: [] } }); f.player.flush(true);
      const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
      f.repo.transaction = action => transaction(() => { action(); throw Error('common-write-failure'); });
      assert.equal(f.call(cmd, args).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
      assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
      f.repo.transaction = transaction; assert.equal(f.call(cmd, args).res, 1);
      assert.ok(f.packets.some(p => p.cmd === 17021)); assert.ok(f.packets.some(p => p.cmd === 12011));
      const claimed = f.state(); assert.deepEqual(f.reload(), claimed);
      f.player.set('activity', f.reload().activity);
      assert.equal(f.call(cmd, args).res, 0); assert.deepEqual(f.state(), claimed); assert.deepEqual(f.reload(), claimed);
      assert.equal(f.packets.some(p => p.cmd === 17021), false);
    } finally { f.db.close(); }
  });
}

for (const cmd of [19101, 31501]) {
  test(`daily query ${cmd} projects state without a transaction, default persistence or unrelated flush`, () => {
    const f = fixture(); try {
      const before = f.state(); let writes = 0;
      f.repo.transaction = () => { writes++; throw Error('queries-must-not-transact'); };
      const result = f.call(cmd);
      assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
      assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
      if (cmd === 19101) {
        assert.equal(result.days, 0); assert.equal(result.cycle, 1);
        assert.equal(getActivitySave(f.player).charge, undefined);
      } else {
        assert.equal(result.status, 1);
        assert.equal(result.gift_list.find((r: any) => r.id === 1).status, 1);
        assert.equal(getActivitySave(f.player).weekend!.date, '');
      }
      assert.deepEqual(f.call(cmd), result); assert.equal(writes, 0);
    } finally { f.db.close(); }
  });
}

test('expired native new-year envelope returns a cacheable closed snapshot and never grants invented rewards', () => {
  const f = fixture(); try {
    const before = f.state();
    for (const activity_id of [3701, 999999, -1]) {
      const info = f.call(19229, { activity_id });
      assert.equal(info.status, 2); assert.equal(info.is_show, 0); assert.equal(info.is_reward, 0);
      if (activity_id === 3701) { assert.equal(info.unique_id, 1021023); assert.ok(info.end_time < Date.parse('2026-10-21') / 1000); }
    }
    assert.equal(f.call(19230).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.packets.some(p => p.cmd === 17021), false);
  } finally { f.db.close(); }
});

test('only a qualifying single payment counts a Shanghai day; opening the panel, split small payments and time rewind never add days', () => {
  const f = fixture(); try {
    // Isolate payment qualification from a real one-yuan daily gift's purchase cap.
    const small = { id: 999999, type: 0, price: 1, gift: 0, gold: 0 };
    f.data.table<any>('charge_data').product[String(small.id)] = small;
    f.setNow('2026-10-23T23:59:59+08:00'); assert.equal(f.call(19103, { id: 100001 }).res, 0);
    for (let i = 0; i < 6; i++) assert.equal(f.call(12302, { type: 0, reward_id: small.id }).res, 1);
    assert.equal(f.call(19101).days, 0);
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 1);
    assert.equal(f.packets.find(p => p.cmd === 19102)?.data.days, 1);
    assert.equal(f.call(19103, { id: 100001 }).res, 1);
    assert.equal(f.call(19101).days, 1); assert.equal(countItem(f.player, 1000050), 250);
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 1); assert.equal(f.call(19101).days, 1);
    f.setNow('2026-10-24T00:00:00+08:00'); assert.equal(f.call(19101).days, 1);
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 1); assert.equal(f.call(19101).days, 2);
    assert.equal(f.call(19103, { id: 100002 }).res, 1);
    f.setNow('2026-10-23T23:59:59+08:00');
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 1); assert.equal(f.call(19101).days, 2);
    f.setNow('2026-10-24T12:00:00+08:00'); assert.equal(f.call(19101).days, 2);
    f.setNow('2026-10-26T12:00:00+08:00'); assert.equal(f.call(19101).days, 2);
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 1); assert.equal(f.call(19101).days, 3);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('recharge rewards, VIP, money and qualifying activity day roll back together on database failure', () => {
  const f = fixture(); try {
    f.call(19101); f.enterRecharge(); f.call(12301); f.player.flush(true);
    const before = f.state(), row = structuredClone(f.player.row), recharge = structuredClone(f.player.get('recharge', () => ({})));
    const transaction = f.repo.transaction.bind(f.repo);
    f.repo.transaction = action => transaction(() => { action(); throw Error('recharge-write-failure'); });
    assert.equal(f.call(12302, { type: 0, reward_id: 2 }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before); assert.deepEqual({ ...f.player.row }, row);
    assert.deepEqual({ ...f.repo.getRole(f.player.rid)! }, row);
    assert.deepEqual(f.player.get('recharge', () => ({})), recharge);
    assert.deepEqual(f.packets.map(p => p.cmd), [12302]);
    f.repo.transaction = transaction; assert.equal(f.call(12302, { type: 0, reward_id: 2 }).res, 1);
    assert.equal(f.call(19101).days, 1); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('the charge cycle advances only after every configured tier was claimed and the next Shanghai day begins', () => {
  const f = fixture(); try {
    const ids = f.data.records<any>('acc_day_charge_data', '1').filter(row => row.cycle_start <= 1 && row.cycle_end >= 1).map(row => Number(row.id));
    f.player.set('activity', { ...getActivitySave(f.player), charge: { cycle: 1, days: 15, last: '2026-10-24', his: ids } }); f.player.flush(true);
    assert.equal(f.call(19101).cycle, 1);
    f.setNow('2026-10-25T00:00:00+08:00'); const next = f.call(19101);
    assert.equal(next.cycle, 2); assert.equal(next.days, 0); assert.deepEqual(next.reward_his, []);
    assert.equal(f.call(19101).cycle, 2); assert.equal(f.call(19103, { id: ids[0] }).res, 0);
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 1);
    assert.equal(f.call(19103, { id: ids[0] }).res, 1); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('native simulated recharge treats its number as a product ID and delivers the same atomic payment as 12302', () => {
  const f = fixture(); try {
    f.call(19101);
    const product: any = f.data.record('charge_data', 'product', 2);
    assert.match(f.call(10110, { cmd: '模拟后台充值 2' }).msg, /发货成功/);
    assert.equal(getRes(f.player, RES_ATTR.gold), Number(product.gold) + Number(product.gift));
    assert.equal(getRes(f.player, RES_ATTR.money), Number(product.price));
    assert.equal(f.call(19101).days, 1); assert.deepEqual(f.reload(), f.state());
    const before = f.state();
    assert.match(f.call(10110, { cmd: '模拟后台充值 999999' }).msg, /无效/); assert.deepEqual(f.state(), before);
  } finally { f.db.close(); }
});

test('legacy panel-view days never become charge credit but previously claimed tier IDs remain protected', () => {
  const f = fixture(); try {
    f.player.set('activity', { login: { days: 99, last: '2026-10-23', his: [100001] } }); f.player.flush(true);
    const info = f.call(19101); assert.equal(info.days, 0); assert.deepEqual(info.reward_his, [{ id: 100001 }]);
    assert.equal(f.call(19103, { id: 100001 }).res, 0); assert.deepEqual(f.reload(), f.state());
    assert.equal(getActivitySave(f.player).login!.days, 99);
  } finally { f.db.close(); }
});

test('charge cards fulfill exact product quantities, update VIP and charge days, persist deletion and reject malformed or short batches', () => {
  const f = fixture(); try {
    const card = addItem(f.player, 1002, 2); f.player.flush(true); const before = f.state();
    for (const quantity of [0, -1, 1.5, 3, NaN]) {
      f.call(17008, { id: card.id, quantity }); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
      assert.deepEqual(f.packets.map(p => p.cmd), [17099]);
    }
    f.call(17008, { id: card.id, quantity: 2 });
    assert.equal(f.packets.find(p => p.cmd === 12302)?.data.res, 1); assert.equal(countItem(f.player, 1002), 0);
    assert.equal(getRes(f.player, RES_ATTR.gold), 716); assert.equal(getRes(f.player, RES_ATTR.money), 60);
    assert.equal(f.player.get<any>('recharge', () => ({})).total_yuan, 60); assert.ok(f.player.row.vip_lev > 0);
    assert.equal(f.call(19101).days, 1); const final = f.state();
    f.call(17008, { id: card.id, quantity: 1 }); assert.deepEqual(f.state(), final); assert.deepEqual(f.reload(), final);
  } finally { f.db.close(); }
});

test('failed charge card transaction restores consumed stack, product rewards, qualifying day, VIP and all success packets', () => {
  const f = fixture(); try {
    const card = addItem(f.player, 1002, 1); f.call(19101); f.player.flush(true);
    const before = f.state(), transaction = f.repo.transaction.bind(f.repo), row = { ...f.player.row };
    f.repo.transaction = action => transaction(() => { action(); throw Error('card-write-failure'); });
    f.call(17008, { id: card.id, quantity: 1 }); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    assert.deepEqual({ ...f.player.row }, row); assert.deepEqual({ ...f.repo.getRole(f.player.rid)! }, row);
    assert.deepEqual(f.packets.map(p => p.cmd), [17099]);
    f.repo.transaction = transaction; f.call(17008, { id: card.id, quantity: 1 });
    assert.equal(countItem(f.player, 1002), 0); assert.equal(f.call(19101).days, 1); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('disabling client simulated purchases preserves owned charge cards and earned first-charge rewards', () => {
  const f = fixture(); try {
    f.world.deps.config.simulatedChargeMode = 'disabled';
    assert.equal(f.call(12302, {type: 0, reward_id: 2}).res, 0);
    const card = addItem(f.player, 1002, 2); f.player.flush(true);
    f.call(17008, {id: card.id, quantity: 2});
    assert.equal(f.packets.find(p => p.cmd === 12302)?.data.res, 1);
    assert.equal(countItem(f.player, 1002), 0); assert.equal(getRes(f.player, RES_ATTR.money), 60);
    const total = f.player.read<any>('recharge').total_yuan;
    assert.equal(f.call(12302, {type: 3, reward_id: 7}).res, 1);
    assert.equal(f.player.read<any>('recharge').total_yuan, total);
    assert.equal(getRes(f.player, RES_ATTR.money), 60);
    assert.equal(f.call(12302, {type: 3, reward_id: 7}).res, 0);
    assert.deepEqual(f.reload(), f.state());
  } finally {f.db.close();}
});

test('daily eighteen-yuan reward resets at Shanghai midnight without retaining yesterday payment or duplicating today', () => {
  const f = fixture(); try {
    f.setNow('2026-10-23T23:59:59+08:00');
    assert.equal(f.call(12302, { type: 0, reward_id: 2 }).res, 1);
    assert.equal(f.call(12302, { type: 3, reward_id: 7 }).res, 1); assert.equal(f.call(12301).is_reward_dfc, 1);
    assert.equal(f.call(12302, { type: 3, reward_id: 7 }).res, 0);
    f.setNow('2026-10-24T00:00:00+08:00');
    assert.equal(f.call(12301).is_reward_dfc, 0); assert.equal(getRes(f.player, RES_ATTR.every_day_charge), 30);
    assert.equal(f.call(12302, { type: 3, reward_id: 7 }).res, 0);
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 1);
    assert.equal(f.call(12302, { type: 3, reward_id: 7 }).res, 0);
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 1);
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 1);
    assert.equal(f.call(12302, { type: 3, reward_id: 7 }).res, 1);
    assert.equal(f.call(12301).reward_his.filter((r: any) => r.reward_id === 7).length, 1);
    assert.equal(getRes(f.player, RES_ATTR.every_day_charge), 18); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('six-yuan three-day rewards unlock from cumulative payment timestamp and require days and earlier claims, with no daily repurchase', () => {
  const f = fixture(); try {
    f.setNow('2026-10-31T23:59:59+08:00');
    assert.equal(f.call(12302, { type: 0, reward_id: 2 }).res, 1);
    const unlocked = f.call(12301).six_time; assert.equal(unlocked, seconds('2026-10-31T23:59:59+08:00'));
    assert.equal(f.call(12302, { type: 1, reward_id: 3 }).res, 0);
    assert.equal(f.call(12302, { type: 1, reward_id: 2 }).res, 0);
    assert.equal(f.call(12302, { type: 1, reward_id: 1 }).res, 1);
    assert.equal(f.call(12302, { type: 1, reward_id: 2 }).res, 0);
    f.setNow('2026-11-01T00:00:00+08:00'); assert.equal(f.call(12301).six_time, unlocked);
    assert.equal(getRes(f.player, RES_ATTR.every_day_charge), 30);
    assert.equal(f.call(12302, { type: 1, reward_id: 2 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.every_day_charge), 0);
    assert.equal(f.call(12302, { type: 1, reward_id: 3 }).res, 0);
    f.setNow('2026-11-02T00:00:00+08:00'); assert.equal(f.call(12302, { type: 1, reward_id: 3 }).res, 1);
    assert.equal(f.call(12302, { type: 1, reward_id: 3 }).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.money), 30); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('midnight query stays read-only when storage fails, while login reset remains atomic and retryable', () => {
  const f = fixture(); try {
    assert.equal(f.call(12302, { type: 0, reward_id: 2 }).res, 1);
    assert.equal(f.call(12302, { type: 3, reward_id: 7 }).res, 1);
    const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
    f.setNow('2026-10-25T00:00:00+08:00');
    f.repo.transaction = action => transaction(() => { action(); throw Error('midnight-save-failure'); });
    assert.equal(f.call(12301).is_reward_dfc, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    assert.deepEqual(f.packets.map(p => p.cmd), [12301]);
    f.enterRecharge(); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    f.repo.transaction = transaction; f.enterRecharge(); assert.equal(f.call(12301).is_reward_dfc, 0);
    assert.equal(getRes(f.player, RES_ATTR.every_day_charge), 0); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('weekend date rewind cannot reset a claimed gift or reopen a previous date', () => {
  const f = fixture(); try {
    assert.equal(f.call(31502, { id: 1 }).res, 1);
    const before = f.state(); f.setNow('2026-10-19T10:00:00+08:00');
    assert.equal(f.call(31502, { id: 3 }).res, 0); assert.equal(f.call(31501).gift_list.find((g: any) => g.id === 3).status, 0);
    f.setNow('2026-10-24T10:00:00+08:00'); assert.equal(f.call(31502, { id: 1 }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('weekend claims roll their date without opening the panel and repeat next week with exact wallet rewards', () => {
  const f = fixture(); try {
    f.setNow('2026-10-23T23:59:59+08:00'); assert.equal(f.call(31502, { id: 1 }).res, 0);
    f.setNow('2026-10-24T00:00:00+08:00'); assert.equal(f.call(31502, { id: 1 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), 200); assert.equal(countItem(f.player, 1000050), 100);
    assert.equal(f.call(31502, { id: 1 }).res, 0);
    f.setNow('2026-10-25T00:00:00+08:00'); assert.equal(f.call(31502, { id: 2 }).res, 1);
    f.setNow('2026-10-26T00:00:00+08:00'); assert.equal(f.call(31502, { id: 3 }).res, 1);
    f.setNow('2026-10-31T00:00:00+08:00'); assert.equal(f.call(31502, { id: 1 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), 600); assert.equal(countItem(f.player, 1000050), 200);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('configured label rewards reach the wallet and fragment rewards preserve quantities', () => {
  const f = fixture(); try {
    const row: any = f.data.sheet('op_lev_award_data', '1')['15'];
    assert.ok(row); row.award = { a: { type: 'gain', label: 'gold', num: 321 }, b: { type: 'gain', label: 'item', base_id: 105130, num: 50 } };
    assert.equal(f.call(19012, { lev: 15 }).res, 1); assert.equal(getRes(f.player, RES_ATTR.gold), 321);
    assert.equal(countItem(f.player, 105130), 50); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('fractional reward identifiers never truncate into valid tiers', () => {
  const f = fixture(); try {
    getActivitySave(f.player).consume!.total = 10000; f.player.markDirty('activity'); f.player.flush(true);
    const before = f.state();
    for (const [cmd, args] of [[19012, { lev: 15.5 }], [19103, { id: 100001.5 }], [31502, { id: 1.5 }], [19331, { task_id: 1.5 }]] as const) {
      assert.equal(f.call(cmd, args).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    }
  } finally { f.db.close(); }
});

test('a qualifying payment cannot replace corrupt durable common-activity JSON, even behind valid cached days', () => {
  const f = fixture(); try {
    const before = f.state(), role = structuredClone(f.player.row);
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.player.rid, 'activity');
    const raw = () => f.db.get<any>('SELECT data FROM role_module WHERE rid=? AND module=?', f.player.rid, 'activity').data;
    assert.equal(f.call(12302, { type: 0, reward_id: 1 }).res, 0);
    assert.equal(raw(), '{broken'); assert.deepEqual(f.state(), before);
    assert.deepEqual({ ...f.player.row }, role); assert.deepEqual({ ...f.repo.getRole(f.player.rid)! }, role);
    assert.deepEqual(f.packets.map(p => p.cmd), [12302]);
  } finally { f.db.close(); }
});
