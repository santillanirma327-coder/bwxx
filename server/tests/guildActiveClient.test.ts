import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import patch from '../../tools/patch_guild_active_client.js';
const config = JSON.parse(readFileSync('data/config/config/guild_active_data.json', 'utf8'))['2'];
function method(source: string, cls: string, name: string, next: string) {
  const start = source.indexOf('var ' + cls + '='), end = source.indexOf('__reflect(' + cls + '.prototype', start);
  const section = source.slice(start, end), token = 'e.prototype.' + name + '=', a = section.indexOf(token) + token.length, b = section.indexOf(',e.prototype.' + next + '=', a);
  assert.ok(start >= 0 && end > start && a >= token.length && b > a);
  return section.slice(a, b);
}
for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
  const source = readFileSync(file, 'utf8'); let red = false, info: any;
  const receive = vm.runInNewContext('(' + method(source, 'GuildCtrl', 'sd18025Hdr', 'uptRed') + ')', {
    RedCtrl: { gInst: () => ({ setRedDotState(_a: any, _b: any, value: boolean) { red = value; } }) }, GuildConst: {},
  });
  const ctrl = { m_curModel: { getHyCfg2: () => config }, getHyLevCfg(level: number) {
    assert.ok(config[level], 'No nonexistent level is requested');
    return { lev: level, ...config[level], awards: Object.values(config[level].award) };
  }, getHyEventList: () => [{ type: 3, count: 0 }], uptRed() {}, sendEvent(_event: any, value: any) { info = value; } };
  const run = (lev: number, exp: number, week: number) => { receive.call(ctrl, { netData: { lev, exp, week_exp: week, daily_exp: 10, events: [{ type: 3, count: 1 }] } }); return info; };
  test(file + ': highest shared tier maps to matching current award and personal claim status without changing shared progress', () => {
    const before = run(2, 10, 10); assert.equal(before.lev, 1); assert.equal(before.levInfo.awards[1].num, 10000);
    assert.equal(before.activeClaimable, true); assert.equal(red, true); assert.equal(before.events[0].count, 1);
    const after = run(2, 0, 10); assert.equal(after.exp, 10); assert.equal(after.week_exp, 10); assert.equal(after.activeClaimable, false); assert.equal(red, false);
    assert.equal(after.levInfo.attr['11'], '100');
  });
  test(file + ': maximum tier 51 renders configured level 50 with no missing next row and exact maximum reward', () => {
    const top = run(51, 4850, 4850); assert.equal(top.lev, 50); assert.equal(top.activeMax, true);
    assert.equal(top.levInfo.awards[1].num, 500000); assert.equal(top.levInfo.attr['11'], '5000');
    assert.equal(top.nLevInfo.lev, 50); assert.equal(run(51, 0, 4850).activeClaimable, false);
  });
  test(file + ': native view uses the actual highest reward, disables claimed and empty tiers, and clears reused item icons', () => {
    const render = vm.runInNewContext('(' + method(source, 'GdHyUi', 'updateData', 'updateAttr') + ')', {
      HtmlUtil: { parser: (v: any) => v }, StringUtil: { format: (s: string, v: any) => s.replace('[0]', v) }, CommonUtils: { setComponentGray() {} },
    });
    const slots: any[] = [{ visible: true }, { visible: true }], title = { text: '下级奖励' }; let reward: any, attr: any;
    const view: any = { cp0: { getChildByName: (name: string) => slots[Number(name.slice(-1)) - 1], numChildren: 1, getChildAt: () => title }, cp5: { labelDisplay: {}, $setValue() {} },
      cp10: {}, cp4: {}, cp3: {}, cp8: {}, cp2: {}, cp11: {}, m_curModel: {}, updateRewardList(r: any) { reward = r; }, updateAttr(r: any) { attr = r; }, updateList() {} };
    render.call(view, { getDataArray: () => [run(2, 10, 10)] }); assert.equal(view.cp8.enabled, true); assert.equal(reward.awards[1].num, 10000); assert.equal(attr.attr['11'], '100'); assert.equal(title.text, '本档奖励'); assert.equal(view.cp8.label, '领取奖励');
    render.call(view, { getDataArray: () => [run(2, 0, 10)] }); assert.equal(view.cp8.enabled, false); assert.equal(view.cp5.labelDisplay.text, '10/10');
    render.call(view, { getDataArray: () => [run(1, 5, 5)] }); assert.equal(view.cp8.enabled, false); assert.deepEqual(slots.map(s => s.visible), [false, false]);
  });
}
test('active patch preserves repeated output and rejects missing, modified or duplicate handlers', () => {
  assert.throws(() => patch.apply(''), /Missing original/);
  const source = readFileSync('../client/js/main.min_e2686cb9.js', 'utf8'); assert.equal(patch.apply(source), source);
  const body = method(source, 'GuildCtrl', 'sd18025Hdr', 'uptRed');
  assert.throws(() => patch.apply(source.replace(body, body.replace('activeClaimable:available', 'unexpected:available'))), /Unexpected original/);
  assert.throws(() => patch.apply(source.replace(body, body + ',e.prototype.sd18025Hdr=' + body)), /Unexpected original/);
});
