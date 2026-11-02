import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {test} from 'node:test';
const source = fs.readFileSync('../client/js/main.min_e2686cb9.js', 'utf8');
const {apply} = createRequire(import.meta.url)('../../tools/patch_gold_products_client.cjs');

function controller(outside = false, gold = 1280) {
  const data = JSON.parse(fs.readFileSync('data/config/config/charge_data.json', 'utf8')).product, original = structuredClone(data), calls: any[] = [];
  const ctx: any = {GlobalCtrl: {gInst: () => ({getCurlModel: () => ({getChargeData: (id: number) => data[id]}), showErrorMsg: (msg: string) => calls.push(['error', msg])})},
    RoleCtrl: {gInst: () => ({getRoleInfo: () => ({gold})})}, PlatformMgr: {gInst: () => ({isOutside: () => outside, pay: (id: number) => calls.push(['sdk',id])})},
    GmCtrl: {gInst: () => ({send10110Msg: (msg: string) => calls.push(['gm',msg])})}};
  vm.createContext(ctx); vm.runInContext(source.slice(0, source.indexOf('\n', source.indexOf('var ProductGoldPayment=')) + 1), ctx);
  const start = source.indexOf('e.prototype.rechargeMoney=function(') + 'e.prototype.rechargeMoney='.length;
  const end = source.indexOf(',e.prototype.reqRechargeGiftStatus=', start); assert.ok(start > 0 && end > start);
  const fn = vm.runInContext('(' + source.slice(start, end) + ')', ctx), self = {send12302: (type: number, id: number) => calls.push(['purchase',type,id])};
  return {buy: (id: number) => fn.call(self, id), ctx, calls, data, original};
}
for (const outside of [true,false]) test(`native commodity payment bypasses cash SDK and GM on outside=${outside}`, () => {
  const f = controller(outside); f.buy(1303); assert.deepEqual(f.calls, [['purchase',0,1303]]); assert.deepEqual(f.data, f.original);
  assert.equal(f.ctx.ProductGoldPayment.productLabel(1303), '1280元宝');
});
test('native ordinary recharge retains SDK and inside GM behavior and its original price', () => {
  const sdk = controller(true); sdk.buy(1); assert.deepEqual(sdk.calls, [['sdk',1]]); assert.equal(sdk.data[1].price, 6);
  const inside = controller(false); inside.buy(1); assert.deepEqual(inside.calls, [['gm','模拟后台充值 1']]);
});
test('native insufficient balance never attempts payment and shows full upfront gold cost', () => {
  const f = controller(true, 1279); f.buy(1303); assert.equal(f.calls.length, 1); assert.match(f.calls[0][1], /1280元宝/);
});
test('gold product patch is repeatable and keeps raw price lookup and standard recharge view intact', () => {
  assert.equal(apply(source), source); assert.doesNotThrow(() => new vm.Script(source));
  const body = source.slice(source.indexOf('var RechargeMoneyUi='), source.indexOf('__reflect(RechargeMoneyUi.prototype'));
  assert.ok(!body.includes('ProductGoldPayment')); assert.ok(source.includes('return this.m_chargeConfig[i]'));
});
