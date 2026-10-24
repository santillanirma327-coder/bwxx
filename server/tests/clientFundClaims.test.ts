import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

test('native premium fund selects the earliest unlocked unclaimed reward after skipped days and keeps an icon when complete', () => {
  const source = fs.readFileSync('../client/js/main.min_e2686cb9.js', 'utf8');
  const ctrl = source.slice(source.indexOf('var FundsCtrl='));
  const start = ctrl.indexOf('e.prototype.sd12303Hdr=') + 'e.prototype.sd12303Hdr='.length;
  const end = ctrl.indexOf(',e.prototype.send12304=', start);
  assert.ok(start > 0 && end > start);
  const city = { addAcivityBtn() {}, setAcivityBtnTime() {}, setAcivityBtnRed() {}, delAcivityBtn() {} };
  const fn = new Function('CityCtrl', 'NetMgr', 'NCityConst', 'PropsCtrl', 'CommonUtils', 'FundsConst', `return (${ctrl.slice(start, end)});`)(
    { gInst: () => city }, { gInst: () => ({ getTime: () => 1 }) }, { EActivityId: {} },
    { gInst: () => ({ getRewardVo: (v: any) => ({ base_id: v.base_id }), getItemDataConfigByBaseId: (id: number) => ({ id }) }) },
    { compareUp: () => (a: any, b: any) => a.id - b.id }, { EVT1: 1, EVT4: 4, EVT5: 5, EFundIds: { fundId1: 81, fundId2: 82 } });
  // Deliberately scrambled source order: the earliest day must win, not array position.
  const awards = [3, 1, 2].map(day => ({ id: day, day, fund_id: 81, term_id: 0, award: [{ base_id: day + 100 }], preview_award: [] }));
  const view: any = { m_curModel: { getCfg: () => [{ fund_id: 81, month_id: 103002 }] },
    getAwardList: () => awards, getAwardCfg: (id: number) => awards.find(row => row.id === id),
    getRedById: () => false, sendEvent() {} };
  const packet: any = { status: 2, fund_list: [{ id: 81, day: 3, term_id: 0, active_time: 1, expire_time: 9, fund_status: 1, reward_his: [] }], card_list: [] };
  fn.call(view, packet); assert.equal(view._fundDt.fundList[0].rewId, 1);
  assert.equal(view._fundDt.fundList[0].day, 3); assert.equal(view._fundDt.fundList[0].rewStatus, true);
  packet.fund_list[0].reward_his = [{ reward_id: 1 }]; fn.call(view, packet); assert.equal(view._fundDt.fundList[0].rewId, 2);
  packet.fund_list[0].reward_his.push({ reward_id: 2 }, { reward_id: 3 }); fn.call(view, packet);
  assert.equal(view._fundDt.fundList[0].rewId, 0); assert.equal(view._fundDt.fundList[0].rewStatus, false);
  assert.ok(view._fundDt.fundList[0].rewVo);
});
