import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const start = source.indexOf('e.prototype.updateData=function(t)', source.indexOf('var RunningManUi='));
  const end = source.indexOf(',e.prototype.showItem=function', start);
  assert.ok(start >= 0 && end > start);
  const update = vm.runInNewContext('(' + source.slice(start, end).replace('e.prototype.updateData=', '') + ')', {
    StringUtil: { format: (key: string, value: number) => key + ':' + value },
    RgManCtrl: { gInst: () => ({ red2: true, diffStatus: 1, red: true }) },
    RoleCtrl: { gInst: () => ({ getRoleInfo: () => ({ lev: 200 }) }) },
    GlobalCtrl: { gInst: () => ({ gConstVByK: () => 100 }) },
  });
  const fixture = (hard = 0, viewType = 0) => {
    const rendered: any[] = [], cfg = { dungeon_id: 1010010 };
    const panel: any = { _isHard: hard, viewType, info: { previous: true }, _curCfg: { previous: true },
      getDungeonDataById: () => cfg, showItem: (value: any) => rendered.push(value), gLang: (key: string) => key };
    for (const key of ['cp0', 'cp5', 'cp6', 'cp9', 'cp13', 'cp14', 'addGroup', 'tipsBtn']) panel[key] = { text: 'previous', visible: false, verticalCenter: 0 };
    return { panel, rendered, cfg };
  };
  const response = (type: number) => ({ type, buy_count: 1, day_count: 2, enter_count: 1, total_buy_count: 3,
    pass_limit: 10, dungeon_data_list: [{ dungeon_baseVo: { dungeon_id: 1071010 } }] });
  for (const type of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    test(file + ': hard tower ignores shared daily dungeon event type ' + type, () => {
      const { panel, rendered } = fixture(1), before = JSON.stringify(panel);
      update.call(panel, { getDataArray: () => [response(type), 1010010] });
      assert.equal(JSON.stringify(panel), before); assert.deepEqual(rendered, []);
    });
  }
  test(file + ': normal tower accepts only type 1 and preserves controls for unrelated daily responses', () => {
    const { panel, rendered, cfg } = fixture();
    for (const type of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      const before = JSON.stringify(panel);
      update.call(panel, { getDataArray: () => [response(type)] });
      assert.equal(JSON.stringify(panel), before); assert.deepEqual(rendered, []);
    }
    const info = response(1); update.call(panel, { getDataArray: () => [info, 1010010] });
    assert.equal(panel.info, info); assert.equal(panel._curCfg, cfg); assert.deepEqual(rendered, [info.dungeon_data_list]);
    assert.equal(panel.cp5.text, '8808:2'); assert.equal(panel.cp6.text, '8809:2'); assert.equal(panel.cp0.text, '');
    assert.equal(panel.cp9.visible, true); assert.equal(panel.cp14.visible, true);
  });
  for (const viewType of [1, 2, 3, 4]) test(file + ': country road ' + viewType + ' accepts only its own dungeon type', () => {
    const { panel, rendered } = fixture(0, viewType);
    for (const type of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].filter(type => type !== viewType + 7)) {
      const before = JSON.stringify(panel); update.call(panel, { getDataArray: () => [response(type)] });
      assert.equal(JSON.stringify(panel), before); assert.deepEqual(rendered, []);
    }
    const info = response(viewType + 7); update.call(panel, { getDataArray: () => [info] });
    assert.equal(panel.info, info); assert.deepEqual(rendered, [info.dungeon_data_list]);
    assert.equal(panel.cp0.text, '8819:10'); assert.equal(panel.cp5.verticalCenter, 10);
  });
  test(file + ': empty shared notifications keep the current panel intact', () => {
    const { panel } = fixture(), before = JSON.stringify(panel);
    for (const value of [undefined, null, [], [undefined], [null]]) update.call(panel, { getDataArray: () => value });
    assert.equal(JSON.stringify(panel), before);
  });
}
