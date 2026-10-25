import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const begin = '/* BWXX_MINGZHAO_CHALLENGE_EVENT_BEGIN */', end = '/* BWXX_MINGZHAO_CHALLENGE_EVENT_END */';
const source = readFileSync(new URL('../../client/js/main.min_e2686cb9.js', import.meta.url), 'utf8');
const start = source.indexOf(begin), finish = source.indexOf(end, start);
assert.ok(start >= 0 && finish > start); const patch = source.slice(start + begin.length, finish);
const evt = (data: any) => ({ getDataArray: () => [data] });
function fixture() {
  class View {
    info: any;
    initView(event: any) { const raw = event.getDataArray()[0], d = raw.cond_list ? raw.dt : raw;
      this.info = raw; return d.enemy_index_list[0].fc + d.enemy_index_list[1].fc; }
  }
  vm.runInNewContext(patch, { SymbolChallUi: View }); return new View();
}
test('credential status on shared EVT6 cannot throw or overwrite a native challenge view', () => {
  const view = fixture(), detail = { award: [], enemy_index_list: [{ fc: 10 }, { fc: 20 }] };
  assert.equal(view.initView(evt(detail)), 30);
  let continued = false;
  assert.doesNotThrow(() => { view.initView(evt({ id: 1, isOpZl: true, countAward: [] })); continued = true; });
  assert.equal(continued, true); assert.equal(view.info, detail);
});
test('real ordinary and condition-wrapped challenge details retain their original arguments and result', () => {
  const view = fixture(), detail = { award: [], enemy_index_list: [{ fc: 11 }, { fc: 22 }] };
  assert.equal(view.initView(evt(detail)), 33); assert.equal(view.info, detail);
  const wrapped = { cond_list: { 1: { star: true } }, dt: detail };
  assert.equal(view.initView(evt(wrapped)), 33); assert.equal(view.info, wrapped);
});
test('absent optional class and incomplete shared events are harmless; patch is installed once in both shipped clients', () => {
  assert.doesNotThrow(() => vm.runInNewContext(patch, {})); const v = fixture();
  for (const payload of [undefined, {}, { award: [] }, { award: [], enemy_index_list: [] }]) assert.doesNotThrow(() => v.initView(evt(payload)));
  for (const file of ['../../client/js/main.min_e2686cb9.js', '../data/acceptance-client/js/main.min_e2686cb9.js']) {
    const s = readFileSync(new URL(file, import.meta.url), 'utf8'); assert.equal(s.split(begin).length - 1, 1); assert.equal(s.split(end).length - 1, 1);
  }
});
