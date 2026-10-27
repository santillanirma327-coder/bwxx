import assert from 'node:assert/strict'; import { test } from 'node:test'; import vm from 'node:vm'; import { readFileSync } from 'node:fs';
for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
 const s = readFileSync(file, 'utf8'), a = s.indexOf('var HeroCtrl='), b = s.indexOf('__reflect(HeroCtrl.prototype', a), p = s.slice(a, b);
 const f = p.match(/e\.prototype\.gLock=(function[\s\S]*?)(?=,e\.prototype\.opHCiceEUi=)/); assert.ok(f); const run = vm.runInNewContext('(' + f[1] + ')');
 test(file + ': a worn animal soul is visibly protected in the original material chooser while an ordinary hero stays selectable', () => {
  const state = { gNotResolveLs: () => [1, 2] }, hero = { field_list: [], lock_status: 0, replace_status: 0, arena_status: 0, isDgn: false, asEId: 3403010 };
  assert.equal(Boolean(run.call(state, hero)), true); hero.asEId = 0; assert.equal(Boolean(run.call(state, hero)), false);
  for (const h of [{ ...hero, field_list: [1] }, { ...hero, lock_status: 1 }, { ...hero, isDgn: true }]) assert.equal(Boolean(run.call(state, h)), true);
 });
}
