import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
 const source = readFileSync(file, 'utf8');
 const start = source.indexOf('var HeroMainUi=');
 const part = source.slice(start, source.indexOf('__reflect(HeroMainUi.prototype', start));
 const match = part.match(/e\.prototype\.selectTab=(function[\s\S]*?)(?=,e\.prototype\.udTabLs=)/);
 assert.ok(match);
 const ctrlStart = source.indexOf('var HeroCtrl=');
 const ctrl = source.slice(ctrlStart, source.indexOf('__reflect(HeroCtrl.prototype', ctrlStart));
 const auto = ctrl.match(/e\.prototype\.autoPut=(function[\s\S]*?)(?=,e\.prototype\.autuPutHandler=)/);
 assert.ok(auto);
 test(`${file}: background automatic star filling preserves the active chooser context and ordinary filling still works`, () => {
  let modal: string | null = 'choice';
  const filled: number[] = [];
  const run = vm.runInNewContext('(' + auto[1] + ')', {
   ViewConst: { soulStUI: 'soul', heroChoiceUi: 'choice' },
   ViewMgr: { gInst: () => ({ viewIsVisible: (key: string) => key === modal }) },
  });
  const state = { curHDt: { base_id: 105010, star: 5 }, curCiceUNDt: { listIndex: 2, num: 3 },
   getHeroStarUpDataListByStar: () => ({ list1: [{ base_id: 105010, num: 1, listIndex: 0 }], list2: [{ base_id: 105090, num: 1, listIndex: 1 }], list3: [{ base_id: 0, star: 5, num: 3, listIndex: 2 }] }),
   autuPutHandler(node: any) { this.curCiceUNDt = node; filled.push(node.listIndex) },
  };
  for (modal of ['choice', 'soul']) {
   run.call(state);
   assert.deepEqual(filled, []);
   assert.deepEqual(state.curCiceUNDt, { listIndex: 2, num: 3 });
  }
  modal = null;
  run.call(state);
  assert.deepEqual(filled, [0, 1]);
 });
 const choiceStart = source.indexOf('var HeroChoiceUi=');
 const choice = source.slice(choiceStart, source.indexOf('__reflect(HeroChoiceUi.prototype', choiceStart));
 const update = choice.match(/e\.prototype\.updateData=(function[\s\S]*?)(?=,e\.prototype\.refreshCollection=)/);
 assert.ok(update);
 test(`${file}: updates for another material group cannot overwrite the current chooser counter`, () => {
  const refreshed: number[] = [];
  const run = vm.runInNewContext('(' + update[1] + ')');
  const state = { data: { nodeData: { listIndex: 2, num: 3 } }, cp3: { text: '已选择：3/3' }, refreshCollection(id: number) { refreshed.push(id) } };
  run.call(state, { getDataArray: () => [{ nodeIndex: 0, idList: [2], hero_id: 2 }] });
  assert.equal(state.cp3.text, '已选择：3/3');
  assert.deepEqual(refreshed, []);
  run.call(state, { getDataArray: () => [{ nodeIndex: 2, idList: [4, 5], hero_id: 6 }] });
  assert.equal(state.cp3.text, '已选择：2/3');
  assert.deepEqual(refreshed, [6]);
 });
 for (const tab of ['starupui', 'herogodui']) {
  test(`${file}: ${tab} background refresh preserves exact committed and temporary choices in the ordinary material dialog`, () => {
   const saved = [[2], [3], [4, 5, 6]], temporary = [[2], [3], [4, 5]];
   let cleared = 0;
   const select = vm.runInNewContext('(' + match[1] + ')', {
    HeroConst: { starUpDataType: { all: 0 } },
    ViewConst: { soulStUI: 'soul', heroChoiceUi: 'choice' },
    ViewMgr: { gInst: () => ({ viewIsVisible: (key: string) => key === 'choice' }) },
   });
   const state: any = {
    listc: { length: 0, refresh() {} }, m_data: {},
    m_curCtrl: { saveCLs1: saved[0], saveCLs2: saved[1], saveCLs3: saved[2], tempCLs1: temporary[0], tempCLs2: temporary[1], tempCLs3: temporary[2],
     clearSaveStarUpChoiceData() { cleared++; this.saveCLs1 = []; this.saveCLs2 = []; this.saveCLs3 = []; this.tempCLs1 = []; this.tempCLs2 = []; this.tempCLs3 = []; } },
    sendViewEvent() {},
   };
   select.call(state, tab);
   assert.equal(cleared, 0, 'background refresh must not erase the visible material selection');
   assert.deepEqual([state.m_curCtrl.saveCLs1, state.m_curCtrl.saveCLs2, state.m_curCtrl.saveCLs3], saved);
   assert.deepEqual([state.m_curCtrl.tempCLs1, state.m_curCtrl.tempCLs2, state.m_curCtrl.tempCLs3], temporary);
  });
 }
}
