import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../../client/js/main.min_e2686cb9.js', import.meta.url), 'utf8');
const begin = '/* BWXX_MINGZHAO_RANK_READY_BEGIN */', end = '/* BWXX_MINGZHAO_RANK_READY_END */';
const start = source.indexOf(begin), finish = source.indexOf(end, start);
assert.ok(start >= 0 && finish > start); const patch = source.slice(start + begin.length, finish);
function fixture() {
  let rank = { my_rank: 1, my_score: 60000, rank_list: [{ role_id: 1, score: 60000 }] }, requests = 0;
  class RankView {
    ready = false; data: typeof rank | undefined; receiver?: (data: typeof rank) => void;
    childrenCreated(label?: string) { this.ready = true; this.receiver = data => { this.data = structuredClone(data); }; return label; }
  }
  let view = new RankView();
  const ctrl = { cs11154() { requests++; view.receiver?.(rank); } };
  vm.runInNewContext(patch, { SymbolRankUI: RankView, SymbolCtrl: { gInst: () => ctrl } });
  return { get view() { return view; }, ctrl, requests: () => requests, recreate() { view = new RankView(); return view; },
    score(value: number) { rank = { ...rank, my_score: value }; } };
}
test('cold rank response lost before view readiness is re-requested and renders real data after setup', () => {
  const f = fixture(); f.ctrl.cs11154(); assert.equal(f.view.data, undefined);
  assert.equal(f.view.childrenCreated('native-result'), 'native-result');
  assert.equal(f.view.data?.my_score, 60000); assert.equal(f.view.data?.rank_list.length, 1); assert.equal(f.requests(), 2);
});
test('recreated view requests current server data and does not retain a previous role or rank snapshot', () => {
  const f = fixture(); f.view.childrenCreated(); assert.equal(f.view.data?.my_score, 60000);
  f.score(0); f.recreate().childrenCreated(); assert.equal(f.view.data?.my_score, 0);
  f.score(123); f.ctrl.cs11154(); assert.equal(f.view.data?.my_score, 123);
});
test('patch is optional when native rank classes are absent and exists only once in the shipped client', () => {
  assert.doesNotThrow(() => vm.runInNewContext(patch, {}));
  assert.equal(source.split(begin).length - 1, 1); assert.equal(source.split(end).length - 1, 1);
});
