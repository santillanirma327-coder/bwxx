import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import patch from '../../tools/patch_guild_recruit_client.js';
for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
  const source = readFileSync(file, 'utf8'), a = source.indexOf('var GdRecruitUi='), b = source.indexOf('__reflect(GdRecruitUi.prototype', a), section = source.slice(a, b);
  const token = 'e.prototype.update=', x = section.indexOf(token) + token.length, y = section.indexOf(',e.prototype.btnClick=', x); assert.ok(a >= 0 && b > a && x >= token.length && y > x);
  const update = vm.runInNewContext('(' + section.slice(x, y) + ')', { GuildConst: { Positions: { Member: 10 } }, HtmlUtil: { parser: (text: string) => text }, StringUtil: { format: (text: string, value: any) => text.replace('[0]', value) } });
  function view() { const hint = { text: '（每日首次发布公告免费）', visible: false }; let closed = 0;
    return { hint, ui: { cp1: { numChildren: 1, getChildAt: () => hint, visible: false }, cp2: { visible: false }, cp3: { textFlow: '' }, gLang: () => '花费[0]元宝', onHide() { closed++; } }, closed: () => closed };
  }
  test(file + ': original free and paid recruitment dialog displays the guild-shared daily allowance and actual20 price', () => {
    const v = view(); update.call(v.ui, { getDataArray: () => [{ post: 100, recruit_count: 0 }] });
    assert.equal(v.ui.cp1.visible, true); assert.equal(v.ui.cp2.visible, false); assert.equal(v.hint.text, '（本军团每日首次发布免费）'); assert.equal(v.hint.visible, true);
    update.call(v.ui, { getDataArray: () => [{ post: 80, recruit_count: 1 }] }); assert.equal(v.ui.cp1.visible, false); assert.equal(v.ui.cp2.visible, true); assert.equal(v.ui.cp3.textFlow, '花费20元宝');
    update.call(v.ui, { getDataArray: () => [{ post: 100, recruit_count: 255 }] }); assert.equal(v.ui.cp2.visible, true); assert.equal(v.closed(), 0);
  });
  test(file + ': an open recruiter dialog closes if its authoritative identity loses management rights', () => {
    const v = view(); update.call(v.ui, { getDataArray: () => [{ post: 10, recruit_count: 0 }] }); update.call(v.ui, { getDataArray: () => [] }); assert.equal(v.closed(), 2);
  });
  test(file + ': canonical public history updates deduplicate the same publication and leave actual private unread count unchanged', () => {
    const c = source.indexOf('var ChatModel='), d = source.indexOf('__reflect(ChatModel.prototype', c), part = source.slice(c, d);
    const extract = (name: string, next: string) => { const key = 'e.prototype.' + name + '=', x = part.indexOf(key) + key.length, y = part.indexOf(next, x); assert.ok(c >= 0 && d > c && x >= key.length && y > x); return part.slice(x, y); };
    const globals: any = { CommonUtils: { compareUp: (key: string) => (a: any, b: any) => a[key] - b[key] }, MessageParser: { GetMsgData: (msg: string) => ({ sourceString: msg }) },
      ChatData: function(this: any) { this.Update = (value: any) => Object.assign(this, value); }, MsgEumn: { ChatShowType: { Normal: 0 }, ChatChannel: { Private: 5 } } };
    const append = vm.runInNewContext('(' + extract('AppendHistoryMsg', ',e.prototype.scmd10412Handler=') + ')', globals);
    const receive = vm.runInNewContext('(' + extract('scmd10413Handler', ',e}') + ')', globals);
    const model: any = { historyTab: {}, chat_num_dic: { 5: 7 }, ShowMsg(value: any) { append.call(this, value); }, setChatNum(count: number, channel: number) { this.chat_num_dic[channel] = count; } };
    const post = { channel: 1, rid: { id: 99, isEqual(other: any) { return this.id === other.id; } }, platform: 'release', zone_id: 1, sendtime: 100, msg: '【军团招募】今日第1次招募' };
    receive.call(model, { arr1: [post], arr2: [] }); receive.call(model, { arr1: [post], arr2: [] });
    assert.equal(model.historyTab[1].length, 1); assert.equal(model.historyTab[1][0].timeInfo, 100); assert.equal(model.chat_num_dic[5], 7);
  });
}
test('recruitment client patch is bounded, repeatable and rejects modified original handlers', () => {
  const source = readFileSync('../client/js/main.min_e2686cb9.js', 'utf8'); assert.equal(patch.apply(source), source); assert.throws(() => patch.apply(''), /Missing original/);
  assert.throws(() => patch.apply(source.replace('this.cp1.visible=0===e.recruit_count', 'this.cp1.visible=1===e.recruit_count')), /Unexpected original/);
});
