import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {WelfareModule} from '../src/game/modules/welfare.ts';
import {BagModule} from '../src/game/modules/bag.ts';
import {addItem, countItem} from '../src/game/services/item.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

function fixture(t: TestContext, gold = 100000, disabled = false) {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config'); t.after(() => db.close());
  const a = repo.findOrCreateAccount({account: 'gold-products', zoneId: 1});
  const p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '元宝商品', lev: 220, career: 0, sex: 1, realm: 1, gold: 0}));
  p.set('wallet', {res: {[RES_ATTR.gold]: gold}, metadata: {keep: 1}}); p.set('bag', {items: [], next_id: 1000, metadata: {keep: 2}});
  p.set('hero', {heroes: [], next_id: 1, max_num: 100, buy_count: 0});
  const packets: any[] = [], handlers = new Map<number, Function>(); let now = 1793592000;
  const world: any = {deps: {...WORLD_DEPS(data), repo}, now: () => now, log: {info() {}, warn() {}, error() {}}, getOnline() {}, broadcast() {}, invalidateRank() {}, modules: []};
  world.deps.config.openTime = now - 9 * 86400;
  world.deps.config.simulatedChargeMode = disabled ? 'disabled' : 'enabled';
  const session: any = {player: p, world, send: (cmd: number, value: any) => packets.push({cmd, value: structuredClone(value)})};
  const module = new RechargeModule(), welfare = new WelfareModule();
  for (const m of [module, welfare, new BagModule()]) m.register({on: (cmd, fn) => handlers.set(cmd, fn)});
  const ctx = (args = {}, cmd = 12302) => ({world, session, cmd, data: args, reply: session.send});
  welfare.onEnter(ctx()); module.onEnter(ctx()); p.flush(true); packets.length = 0;
  const credit = () => ({money: getRes(p, RES_ATTR.money), daily: getRes(p, RES_ATTR.every_day_charge), total: p.read<any>('recharge')?.total_yuan,
    six: p.read<any>('recharge')?.six_time, hundred: p.read<any>('recharge')?.hundred_time, vip: p.row.vip_lev,
    chargeDays: structuredClone(p.read<any>('welfare')?.chargeDays), cards: structuredClone(p.read<any>('welfare')?.cards)});
  const snapshot = () => ({sql: db.all('SELECT * FROM role_module ORDER BY module'), row: structuredClone(p.row), dirty: p.dirtyCount,
    cache: structuredClone(['wallet','bag','recharge','welfare','jadeMine','mingzhao','unrelated'].map(k => [k, p.peek(k)]))});
  return {db, repo, p, data, world, session, module, packets, ctx, credit, snapshot, advance: () => {now += 86400;},
    invoke(cmd: number, args = {}) {packets.length = 0; handlers.get(cmd)!(ctx(args, cmd));},
    buy(id: number, type = 0) {packets.length = 0; handlers.get(12302)!(ctx({type, reward_id: id})); return packets.find(v => v.cmd === 12302)?.value;}};
}

for (const id of [11,21,31,46,51,71,1303,1306,3601]) test(`product ${id} pays exact gold and never manufactures cash progress`, t => {
  const f = fixture(t), product = f.data.record<any>('charge_data', 'product', id)!;
  const before = f.credit(), gold = getRes(f.p, RES_ATTR.gold);
  assert.equal(f.buy(id).res, 1);
  const rewardRow = id === 46 ? f.data.record<any>('activity_gift_snap_up_data', '2', 100006)
    : [11,21,31].includes(id) ? f.data.records<any>('welfare_data', '3').find(r => r.gift_id === id) : undefined;
  const includedGold = Object.values<any>(rewardRow?.award ?? {}).filter(d => d.label === 'gold' || d.label === 'item' && d.base_id === 2).reduce((sum, d) => sum + d.num, 0);
  assert.equal(getRes(f.p, RES_ATTR.gold), gold - product.price * 10 + product.gold + product.gift + includedGold);
  assert.deepEqual(f.credit(), before);
  const cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  for (const key of ['wallet','bag','recharge','welfare','jadeMine','mingzhao']) assert.deepEqual(cold.read(key), f.p.read(key));
});

for (const id of [11,71,81,1303,1306]) test(`product ${id} cannot spend its own reward before paying`, t => {
  const f = fixture(t, 0); f.p.set('unrelated', {pending: id}); const before = f.snapshot();
  assert.equal(f.buy(id).res, 0); assert.match(f.packets[0].value.msg, /元宝不足/);
  assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets.map(v => v.cmd), [12302]);
});

test('equivalent returned gold still requires sufficient initial balance and preserves pass rights', t => {
  const f = fixture(t, 1280), before = f.credit();
  assert.equal(f.buy(1303).res, 1); assert.equal(getRes(f.p, RES_ATTR.gold), 1280);
  assert.equal(f.p.read<any>('jadeMine').order.is_adv, 1); assert.deepEqual(f.credit(), before);
  const paid = f.snapshot(); assert.equal(f.buy(1303).res, 0); assert.deepEqual(f.snapshot(), paid);
});

test('simulated recharge disabled still allows gold purchases but refuses ordinary topups', t => {
  const f = fixture(t, 1000, true); assert.equal(f.buy(11).res, 1); assert.equal(getRes(f.p, RES_ATTR.gold), 1010);
  const before = f.snapshot(); assert.equal(f.buy(1).res, 0); assert.deepEqual(f.snapshot(), before);
});

test('gold purchase on the next day does not reset or increase recharge progress', t => {
  const f = fixture(t); assert.equal(f.buy(1).res, 1); const before = f.credit(); f.advance();
  assert.equal(f.buy(11).res, 1); assert.deepEqual(f.credit(), before);
});

test('partially written purchase rolls back debit reward rights and pending, then retries once', t => {
  const f = fixture(t, 1280); f.p.set('unrelated', {pending: true}); const before = f.snapshot(), save = f.repo.saveModule.bind(f.repo); let writes = 0;
  f.repo.saveModule = (...args) => {save(...args); if (++writes === 2) throw Error('after actual SQL');};
  assert.equal(f.buy(1303).res, 0); assert.equal(writes, 2); assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets.map(v => v.cmd), [12302]);
  f.repo.saveModule = save; assert.equal(f.buy(1303).res, 1); assert.equal(getRes(f.p, RES_ATTR.gold), 1280);
});

test('ordinary topup preserves base gold bonus and paid credit', t => {
  const f = fixture(t, 0); assert.equal(f.buy(1).res, 1); assert.equal(getRes(f.p, RES_ATTR.gold), 66);
  assert.equal(f.credit().money, 6); assert.equal(f.credit().daily, 6); assert.equal(f.credit().total, 6);
});

test('the fixed exchange rate matches all twelve ordinary base amounts, excluding their bonuses', t => {
  const f = fixture(t), rows = f.data.records<any>('charge_data', 'product').filter(r => r.type === 0);
  assert.equal(rows.length, 12); for (const row of rows) assert.equal(row.gold, row.price * 10);
});

for (const key of ['wallet','bag','recharge','welfare']) for (const raw of ['{broken','null','[]']) test(`gold purchase protects corrupt durable ${key} ${raw} behind valid pending state`, t => {
  const f = fixture(t); f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, key);
  f.p.set('unrelated', {pending: true}); const before = f.snapshot(); assert.equal(f.buy(11).res, 0);
  assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets.map(v => v.cmd), [12302]);
});

for (const balance of [-1, '1280', 0x100000000]) test(`invalid gold balance ${balance} cannot pay a rebated product`, t => {
  const f = fixture(t); f.p.read<any>('wallet').res[String(RES_ATTR.gold)] = balance; f.p.markDirty('wallet');
  const before = f.snapshot(); assert.equal(f.buy(1303).res, 0); assert.deepEqual(f.snapshot(), before);
});

test('an oversized rebate rolls back a valid debit before any success notification', t => {
  const f = fixture(t, 0xffffffff); const before = f.snapshot(); assert.equal(f.buy(11).res, 0);
  assert.match(f.packets[0].value.msg, /上限/); assert.deepEqual(f.snapshot(), before);
});

test('bulk exact-SKU purchase needs the entire upfront price even when each unit returns gold', t => {
  const f = fixture(t, 4000); const before = f.snapshot();
  assert.throws(() => f.p.commitMutation(() => f.module.deliverProduct(f.ctx(), 46, 2)), /元宝不足/);
  assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets, []);
});

test('charge card redemption cannot route a non-topup product through a free settlement', t => {
  const f = fixture(t); const before = f.snapshot();
  assert.throws(() => f.p.commitMutation(() => f.module.redeemChargeCard(f.ctx(), 1303, 1)), /充值卡商品/);
  assert.deepEqual(f.snapshot(), before);
});

test('all seventeen incomplete limited gifts remain unavailable until eligibility and quotas are implemented', t => {
  const f = fixture(t), rows = f.data.records<any>('charge_data', 'product').filter(r => [10,11].includes(r.type));
  assert.equal(rows.length, 17); const before = f.snapshot();
  for (const row of rows) {assert.equal(f.buy(row.id).res, 0); assert.deepEqual(f.snapshot(), before);}
});

for (const quantity of [1,2]) test(`real bag redemption of ${quantity} charge cards preserves ordinary gold bonus and paid progress without a gold debit`, t => {
  const f = fixture(t, 0, true); addItem(f.p, 1001, quantity); f.p.flush(true);
  const card = f.p.read<any>('bag').items.find((i: any) => i.base_id === 1001);
  f.invoke(17008, {id: card.id, quantity}); assert.equal(f.packets.find(v => v.cmd === 12302)?.value.res, 1);
  assert.equal(countItem(f.p, 1001), 0); assert.equal(getRes(f.p, RES_ATTR.gold), 66 * quantity);
  assert.equal(f.credit().money, 6 * quantity); assert.equal(f.credit().total, 6 * quantity);
});

test('real charge card consumption and ordinary credit roll back after partial SQL failure', t => {
  const f = fixture(t, 0, true); addItem(f.p, 1001, 1); f.p.flush(true); const card = f.p.read<any>('bag').items.find((i: any) => i.base_id === 1001);
  const before = f.snapshot(), save = f.repo.saveModule.bind(f.repo); let writes = 0;
  f.repo.saveModule = (...args) => {save(...args); if (++writes === 2) throw Error('partial card SQL');};
  f.invoke(17008, {id: card.id, quantity: 1}); assert.equal(writes, 2); assert.deepEqual(f.snapshot(), before);
  assert.ok(!f.packets.some(v => v.cmd === 12302 || v.cmd === 17021));
  f.repo.saveModule = save; f.invoke(17008, {id: card.id, quantity: 1}); assert.equal(getRes(f.p, RES_ATTR.gold), 66); assert.equal(countItem(f.p, 1001), 0);
});
