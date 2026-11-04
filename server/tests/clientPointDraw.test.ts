import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {test} from 'node:test';

for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
  const source = fs.readFileSync(file, 'utf8');
  function callback(name: string, globals: object = {}) {
    const tag = `e.prototype.${name}=`, start = source.indexOf(tag);
    assert.ok(start >= 0);
    const end = source.indexOf(',e.prototype.', start + tag.length);
    return vm.runInNewContext('(' + source.slice(start + tag.length, end) + ')', globals);
  }
  for (const status of [0, 1]) test(`${file}: actual 30610 status ${status} reaches model and preserves red meaning`, () => {
    const events: string[] = [], errors: unknown[] = [];
    const model: any = {pjSetsRed: true, scmd30607Data: {first_red_status: 0, wish_item_bid: 105010},
      sendEvent: (e: string) => events.push(e), setRed: () => events.push('red')};
    model.sd30610hdr = callback('sd30610hdr', {DesenoActivityConst: {EVT3: 'point'}});
    const receive = callback('on30610', {GlobalCtrl: {gInst: () => ({showErrorMsg: (e: unknown) => errors.push(e)})}});
    receive.call({m_curModel: model}, {netData: {first_red_status: status}});
    assert.deepEqual(errors, []);
    assert.equal(model.scmd30607Data.first_red_status, status);
    assert.equal(model.scmd30607Data.wish_item_bid, 105010);
    assert.equal(model.pjSetsRed, status === 0);
    assert.deepEqual(events, ['point', 'red']);
  });
  for (const data of [undefined, null, {}, {res: 1}, {first_red_status: '1'}, {first_red_status: 2}]) {
    test(`${file}: invalid or absent 30610 ${JSON.stringify(data)} has no side effects`, () => {
      let calls = 0;
      const receive = callback('on30610', {GlobalCtrl: {gInst: () => ({showErrorMsg: () => calls++})}});
      receive.call({m_curModel: {sd30610hdr: () => calls++}}, {netData: data});
      assert.equal(calls, 0);
    });
  }
  test(`${file}: red-read before point info arrives does not invent a cache`, () => {
    const model: any = {sendEvent() {}, setRed() {}};
    callback('sd30610hdr', {DesenoActivityConst: {EVT3: 'point'}}).call(model, {first_red_status: 1});
    assert.equal(model.scmd30607Data, undefined);
    assert.equal(model.pjSetsRed, false);
  });
}
