import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import fs from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {WelfareModule} from '../src/game/modules/welfare.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {encodeFrame} from '../src/net/codec.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config'), schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
// Reviewed from actual fulfillment call sites, including partially fulfilled passes.
const deferred = new Set([6,12,13,14,15,16,17,18,21,22,23,24,25,26,27,33,35,36,37,38,39]);
const products = data.records<any>('charge_data', 'product').filter(row => deferred.has(Number(row.type)));
assert.equal(products.length, 141);

function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({account: 'charge-availability', zoneId: 1});
  const p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '购买可用性', lev: 220, career: 0, sex: 1, realm: 1, gold: 0}));
  p.set('hero', {heroes: [], next_id: 1, max_num: 100, buy_count: 0});
  p.set('wallet', {res: {}, metadata: {keep: 'wallet'}}); p.set('bag', {items: [], next_id: 1000, metadata: {keep: 'bag'}});
  let now = 1793592000; const packets: {cmd: number; value: any}[] = [], handlers = new Map<number, Function>();
  const world: any = {deps: {...WORLD_DEPS(data), repo}, now: () => now, log: {info() {}, warn() {}, error() {}}, getOnline() {}, broadcast() {}, invalidateRank() {}, modules: []};
  const session: any = {player: p, world, send(cmd: number, value: any) {encodeFrame(cmd, schemas[cmd], value, {fillDefaults: false}); packets.push({cmd, value: structuredClone(value)});}};
  const module = new RechargeModule(), welfare = new WelfareModule();
  for (const m of [module, welfare]) m.register({on: (cmd, fn) => handlers.set(cmd, fn)});
  const context = (cmd = 0, args = {}) => ({world, session, cmd, data: args, reply: session.send});
  welfare.onEnter(context()); module.onEnter(context()); p.flush(true); packets.length = 0;
  const snapshot = () => ({sql: db.all('SELECT * FROM role_module ORDER BY module'), roles: db.all('SELECT * FROM role WHERE rid=?', p.rid), row: structuredClone(p.row), dirty: p.dirtyCount,
    cache: structuredClone(['wallet','bag','recharge','welfare','jadeMine','mingzhao','unrelated'].map(key => [key, p.peek(key)]))});
  return {db, repo, p, module, world, packets, context, snapshot, advance: (seconds: number) => {now += seconds;},
    call(type: number, id: number) {packets.length = 0; handlers.get(12302)!(context(12302, {type, reward_id: id})); return packets.find(packet => packet.cmd === 12302)?.value;}};
}

for (const product of products) test(`unimplemented product ${product.id} type ${product.type} never mints paid credit or partial rewards`, t => {
  const f = fixture(t); f.p.set('unrelated', {pending: product.id}); const before = f.snapshot();
  for (const type of [Number(product.type), 0]) {
    const reply = f.call(type, product.id);
    const observed = {id: product.id, actual: reply, durablePaid: f.repo.loadModule<any>(f.p.rid, 'recharge', {})?.total_yuan, bagEntries: f.p.read<any>('bag').items.length};
    assert.equal(reply?.res, 0, JSON.stringify(observed)); assert.match(reply.msg, /商品.*未开放/);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets.map(packet => packet.cmd), [12302]);
  }
});

test('unimplemented purchase rejection restores date repair and retains unrelated pending', t => {
  const f = fixture(t); f.advance(86400); f.p.set('unrelated', {keep: 3}); const before = f.snapshot();
  assert.equal(f.call(products[0].type, products[0].id)?.res, 0); assert.deepEqual(f.snapshot(), before);
});

test('bulk shared fulfillment rejects unavailable products before partial benefits', t => {
  const f = fixture(t); f.p.set('unrelated', {keep: 4}); const before = f.snapshot();
  assert.throws(() => f.p.commitMutation(() => f.module.deliverProduct(f.context(), products[0].id, 2)), /商品.*未开放/);
  assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets, []);
});

test('future unknown types and unimplemented variants of supported pass types fail closed', t => {
  const f = fixture(t), original = data.record.bind(data), adapter = Object.create(data);
  adapter.record = (table: string, sheet: string, id: number) => table === 'charge_data' && sheet === 'product' && id >= 990001 && id <= 990003
    ? {id, type: [41,20,40][id - 990001], price: 128, gift: 0, gold: 1280, name: 'Future fixture product'} : original(table, sheet, id);
  f.world.deps.data = adapter; const before = f.snapshot();
  for (const id of [990001,990002,990003]) {assert.equal(f.call(0, id)?.res, 0); assert.deepEqual(f.snapshot(), before);}
});

for (const id of [1303,1306]) test(`implemented independent pass SKU ${id} still grants exact rights and gold durably once`, t => {
  const f = fixture(t), product = data.record<any>('charge_data', 'product', id)!;
  f.p.read<any>('wallet').res[String(RES_ATTR.gold)] = Number(product.price) * 10; f.p.markDirty('wallet'); f.p.flush(true);
  assert.equal(f.call(product.type, id)?.res, 1);
  assert.equal(getRes(f.p, RES_ATTR.gold), Number(product.gift) + Number(product.gold));
  assert.equal(getRes(f.p, RES_ATTR.money), 0);
  if (id === 1303) assert.equal(f.p.read<any>('jadeMine').order.is_adv, 1);
  else assert.equal(f.p.read<any>('mingzhao').zlAdv, 1);
  const cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  for (const key of ['wallet','bag','recharge','welfare',id === 1303 ? 'jadeMine' : 'mingzhao']) assert.deepEqual(cold.read(key), f.p.read(key));
  const before = f.snapshot(); assert.equal(f.call(0, id)?.res, 0); assert.deepEqual(f.snapshot(), before);
});
