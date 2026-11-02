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

const data = new GameData('data/config');
const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
const products = data.records<any>('charge_data', 'product').filter(row => Number(row.type) === 19);
assert.equal(products.length, 16);

function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({account: 'luoyang-unavailable', zoneId: 1});
  const p = new Player(repo, repo.createRole({accountId: account.id, zoneId: 1, name: '商队边界', lev: 150, career: 0, sex: 1, realm: 1, gold: 0}));
  p.set('hero', {heroes: [], next_id: 1, max_num: 100, buy_count: 0});
  p.set('wallet', {res: {}, metadata: {keep: 'wallet'}}); p.set('bag', {items: [], next_id: 1000, metadata: {keep: 'bag'}});
  let now = 1793592000;
  const packets: {cmd: number; value: any}[] = [], handlers = new Map<number, Function>();
  const world: any = {deps: {...WORLD_DEPS(data), repo}, now: () => now, log: {info() {}, warn() {}, error() {}}, getOnline() {}, broadcast() {}, invalidateRank() {}};
  const session: any = {player: p, world, send(cmd: number, value: any) {
    encodeFrame(cmd, schemas[cmd], value, {fillDefaults: false}); packets.push({cmd, value: structuredClone(value)});
  }};
  const module = new RechargeModule(), welfare = new WelfareModule();
  for (const m of [module, welfare]) m.register({on: (cmd, fn) => handlers.set(cmd, fn)});
  const context = (cmd = 0, args = {}) => ({world, session, cmd, data: args, reply: session.send});
  welfare.onEnter(context()); module.onEnter(context()); p.flush(true); packets.length = 0;
  const snapshot = () => ({sql: db.all('SELECT * FROM role_module ORDER BY module'), role: db.all('SELECT * FROM role WHERE rid=?', p.rid),
    row: structuredClone(p.row), dirty: p.dirtyCount, cache: structuredClone(['wallet', 'bag', 'recharge', 'welfare', 'unrelated'].map(key => [key, p.peek(key)]))});
  return {db, repo, p, module, packets, context, snapshot, advance: (n: number) => {now += n;},
    call(type: number, id: number) {packets.length = 0; handlers.get(12302)!(context(12302, {type, reward_id: id})); return packets.find(packet => packet.cmd === 12302)?.value;}};
}

for (const product of products) for (const type of [19, 0]) {
  test(`unavailable original caravan SKU ${product.id} rejects request type ${type} before any paid benefit or progress`, t => {
    const f = fixture(t); f.p.set('unrelated', {pending: product.id});
    const before = f.snapshot(), result = f.call(type, product.id);
    assert.equal(result?.res, 0); assert.match(result.msg, /洛阳商队.*未开放/);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets.map(packet => packet.cmd), [12302]);
  });
}

test('unavailable caravan purchase rolls back recharge day repair while retaining unrelated pending', t => {
  const f = fixture(t); f.advance(86400); f.p.set('unrelated', {keep: 7}); const before = f.snapshot();
  assert.equal(f.call(19, products[0].id)?.res, 0); assert.deepEqual(f.snapshot(), before);
});

test('shared product fulfillment rejects caravan batch before cash VIP and reward writes', t => {
  const f = fixture(t); f.p.set('unrelated', {keep: 8}); const before = f.snapshot();
  assert.throws(() => f.p.commitMutation(() => f.module.deliverProduct(f.context(), products[0].id, 2)), /洛阳商队.*未开放/);
  assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.packets, []);
});

test('supported original ordinary recharge still delivers exact gold and paid progress durably', t => {
  const f = fixture(t), product = data.records<any>('charge_data', 'product').find(row => Number(row.type) === 0)!;
  const before = getRes(f.p, RES_ATTR.gold), result = f.call(0, product.id);
  assert.equal(result.res, 1); assert.equal(getRes(f.p, RES_ATTR.gold), before + Number(product.gift) + Number(product.gold));
  assert.equal(getRes(f.p, RES_ATTR.money), Number(product.price));
  const cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  for (const key of ['wallet', 'bag', 'recharge', 'welfare']) assert.deepEqual(cold.read(key), f.p.read(key));
});
